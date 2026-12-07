import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    throw new Error(".env.local tidak ditemukan.");
  }
  const raw = fs.readFileSync(envPath, "utf8");
  const env = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    env[key] = val;
  }
  return env;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  );
  return Math.round(sorted[idx] * 100) / 100;
}

function summarizeDurations(records, wallMs) {
  const durations = records.map((r) => r.ms).sort((a, b) => a - b);
  const okCount = records.filter((r) => r.ok).length;
  const errCount = records.length - okCount;
  const avg =
    durations.length > 0
      ? Math.round(
          (durations.reduce((a, b) => a + b, 0) / durations.length) * 100
        ) / 100
      : 0;
  const statusCounts = {};
  for (const r of records) {
    const k = String(r.status);
    statusCounts[k] = (statusCounts[k] ?? 0) + 1;
  }
  return {
    count: records.length,
    ok: okCount,
    errors: errCount,
    error_rate_pct:
      records.length > 0
        ? Math.round((errCount / records.length) * 10000) / 100
        : 0,
    avg_ms: avg,
    p50_ms: percentile(durations, 50),
    p95_ms: percentile(durations, 95),
    p99_ms: percentile(durations, 99),
    max_ms: durations.length > 0 ? Math.round(durations[durations.length - 1] * 100) / 100 : 0,
    rps: wallMs > 0 ? Math.round((records.length / (wallMs / 1000)) * 100) / 100 : 0,
    statuses: statusCounts,
  };
}

class CookieClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  applySetCookies(headers) {
    const setCookies =
      typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const firstPart = raw.split(";")[0];
      const eq = firstPart.indexOf("=");
      if (eq > 0) {
        const name = firstPart.slice(0, eq).trim();
        const value = firstPart.slice(eq + 1).trim();
        if (value === "") {
          this.cookies.delete(name);
        } else {
          this.cookies.set(name, value);
        }
      }
    }
  }

  cookieHeader() {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  async request(method, pathname, body) {
    const start = performance.now();
    const headers = {};
    const cookieStr = this.cookieHeader();
    if (cookieStr) headers.Cookie = cookieStr;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    try {
      const res = await fetch(`${this.baseUrl}${pathname}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      this.applySetCookies(res.headers);
      let json = null;
      const text = await res.text();
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = { raw: text.slice(0, 200) };
      }
      const ms = performance.now() - start;
      return {
        ok: res.ok,
        status: res.status,
        ms,
        data: json,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        ms: performance.now() - start,
        data: { error: err instanceof Error ? err.message : "network_error" },
      };
    }
  }
}

async function runStage({
  stageName,
  baseUrl,
  students,
  lecturerCreds,
  examId,
  questions,
  supabaseAdmin,
}) {
  // Ensure clean sessions for this exam before running stage
  await supabaseAdmin.from("exam_sessions").delete().eq("exam_id", examId);

  const studentClients = students.map(() => new CookieClient(baseUrl));
  const lecturerClient = new CookieClient(baseUrl);

  // Lecturer logs in once before monitoring
  const lecLogin = await lecturerClient.request("POST", "/api/auth/login", {
    identifier: lecturerCreds.email,
    email: lecturerCreds.email,
    password: lecturerCreds.password,
    expectedRole: "lecturer",
  });
  if (!lecLogin.ok) {
    throw new Error(`Lecturer login failed: ${lecLogin.status} ${JSON.stringify(lecLogin.data)}`);
  }

  const stageStart = performance.now();

  // 1. Concurrent Login
  const loginWallStart = performance.now();
  const loginRecords = await Promise.all(
    students.map((st, idx) =>
      studentClients[idx].request("POST", "/api/auth/login", {
        identifier: st.nim,
        password: st.nim,
        expectedRole: "student",
      })
    )
  );
  const loginWallMs = performance.now() - loginWallStart;

  // Retry any 429 rate-limited logins in staggered batches with backoff so we can still benchmark
  // full N-concurrent exam_start, autosave, monitoring, and submit cleanly
  let pendingIndices = loginRecords
    .map((r, idx) => (r.status === 429 ? idx : -1))
    .filter((idx) => idx !== -1);

  const retryRecords = [];
  for (let round = 1; round <= 4 && pendingIndices.length > 0; round += 1) {
    const waitMs = round === 1 ? 5000 : round === 2 ? 15000 : 25000;
    console.log(
      `[load-test] ${pendingIndices.length} logins hit Supabase Auth 429; waiting ${waitMs / 1000}s before retry round ${round}...`
    );
    await new Promise((r) => setTimeout(r, waitMs));

    const nextPending = [];
    for (let i = 0; i < pendingIndices.length; i += 5) {
      const slice = pendingIndices.slice(i, i + 5);
      const resSlice = await Promise.all(
        slice.map((idx) =>
          studentClients[idx].request("POST", "/api/auth/login", {
            identifier: students[idx].nim,
            password: students[idx].nim,
            expectedRole: "student",
          })
        )
      );
      resSlice.forEach((res, j) => {
        retryRecords.push(res);
        if (!res.ok) nextPending.push(slice[j]);
      });
      if (i + 5 < pendingIndices.length) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
    pendingIndices = nextPending;
  }

  // 2. Concurrent Dashboard + Exam Open (/start)
  const startWallStart = performance.now();
  const [dashRecords, startRecords] = await Promise.all([
    Promise.all(
      studentClients.map((c) => c.request("GET", "/api/student/dashboard"))
    ),
    Promise.all(
      studentClients.map((c) =>
        c.request("POST", `/api/student/exams/${examId}/start`)
      )
    ),
  ]);
  const startWallMs = performance.now() - startWallStart;

  const sessionIds = startRecords.map((r) => r.data?.session?.id ?? null);

  // 3. Three Concurrent Autosave & Question-Switch Waves + Concurrent Lecturer Monitoring & Notifications
  const autosaveRecords = [];
  const monitoringRecords = [];
  const notifRecords = [];
  const autosaveWallStart = performance.now();

  for (let wave = 1; wave <= 3; wave += 1) {
    const wavePromises = sessionIds.map((sid, idx) => {
      if (!sid) {
        return Promise.resolve({
          ok: false,
          status: 0,
          ms: 0,
          data: { error: "no_session" },
        });
      }
      const q1 = questions[0];
      const q2 = questions[1];
      const q3 = questions[2];
      const nim = students[idx].nim;

      const answersPayload =
        wave === 1
          ? [
              {
                question_id: q1.id,
                answer_text: `<p>[${nim}] Jawaban soal 1 gelombang ${wave}</p>`,
              },
            ]
          : wave === 2
            ? [
                {
                  question_id: q1.id,
                  answer_text: `<p>[${nim}] Jawaban soal 1 finalisasi gelombang 2</p>`,
                },
                {
                  question_id: q2.id,
                  answer_text: `<p>[${nim}] Jawaban soal 2 gelombang 2</p>`,
                },
              ]
            : [
                {
                  question_id: q2.id,
                  answer_text: `<p>[${nim}] Jawaban soal 2 finalisasi gelombang 3</p>`,
                },
                {
                  question_id: q3.id,
                  answer_text: `<p>[${nim}] Jawaban soal 3 gelombang 3</p>`,
                },
              ];

      return studentClients[idx].request("POST", `/api/sessions/${sid}/autosave`, {
        answers: answersPayload,
        current_question_order: wave,
      });
    });

    const notifPromises = studentClients.map((c) =>
      c.request("GET", "/api/student/notifications")
    );
    const monPromise = lecturerClient.request(
      "GET",
      `/api/lecturer/monitoring?examId=${examId}&limit=100`
    );

    const [waveRes, notifRes, monRes] = await Promise.all([
      Promise.all(wavePromises),
      Promise.all(notifPromises),
      monPromise,
    ]);
    autosaveRecords.push(...waveRes);
    notifRecords.push(...notifRes);
    monitoringRecords.push(monRes);
  }
  const autosaveWallMs = performance.now() - autosaveWallStart;

  // 4. Concurrent Submit
  const submitWallStart = performance.now();
  const submitRecords = await Promise.all(
    sessionIds.map((sid, idx) => {
      if (!sid) {
        return Promise.resolve({
          ok: false,
          status: 0,
          ms: 0,
          data: { error: "no_session" },
        });
      }
      const nim = students[idx].nim;
      return studentClients[idx].request("POST", `/api/sessions/${sid}/submit`, {
        reason: "manual",
        answers: [
          {
            question_id: questions[0].id,
            answer_text: `<p>[${nim}] Jawaban soal 1 finalisasi gelombang 2</p>`,
          },
          {
            question_id: questions[1].id,
            answer_text: `<p>[${nim}] Jawaban soal 2 finalisasi gelombang 3</p>`,
          },
          {
            question_id: questions[2].id,
            answer_text: `<p>[${nim}] Jawaban soal 3 gelombang 3</p>`,
          },
        ],
      });
    })
  );
  const submitWallMs = performance.now() - submitWallStart;

  // Final lecturer monitoring check after submit
  const finalMon = await lecturerClient.request(
    "GET",
    `/api/lecturer/monitoring?examId=${examId}&limit=100`
  );
  monitoringRecords.push(finalMon);

  // Verify DB Integrity for this stage
  const { data: dbSessions } = await supabaseAdmin
    .from("exam_sessions")
    .select("id, student_id, status")
    .eq("exam_id", examId);

  const submittedSessions = (dbSessions ?? []).filter(
    (s) => s.status === "submitted"
  );
  const sIds = (dbSessions ?? []).map((s) => s.id);
  const { data: dbAnswers } =
    sIds.length > 0
      ? await supabaseAdmin
          .from("answers")
          .select("session_id, question_id, answer_text")
          .in("session_id", sIds)
      : { data: [] };

  const pairKeys = new Set();
  let duplicates = 0;
  for (const ans of dbAnswers ?? []) {
    const key = `${ans.session_id}:${ans.question_id}`;
    if (pairKeys.has(key)) duplicates += 1;
    pairKeys.add(key);
  }

  const totalWallMs = performance.now() - stageStart;
  const allOps = [
    ...loginRecords,
    ...dashRecords,
    ...startRecords,
    ...autosaveRecords,
    ...notifRecords,
    ...monitoringRecords,
    ...submitRecords,
  ];

  return {
    stage: stageName,
    users: students.length,
    total_wall_ms: Math.round(totalWallMs),
    overall: summarizeDurations(allOps, totalWallMs),
    operations: {
      login_burst: summarizeDurations(loginRecords, loginWallMs),
      login_rate_limited_count: loginRecords.filter((r) => r.status === 429).length,
      login_staggered_retry:
        retryRecords.length > 0 ? summarizeDurations(retryRecords, 1000) : null,
      dashboard: summarizeDurations(dashRecords, startWallMs),
      exam_start: summarizeDurations(startRecords, startWallMs),
      autosave_3_waves: summarizeDurations(autosaveRecords, autosaveWallMs),
      notifications_poll: summarizeDurations(notifRecords, autosaveWallMs),
      lecturer_monitoring: summarizeDurations(monitoringRecords, autosaveWallMs),
      submit: summarizeDurations(submitRecords, submitWallMs),
    },
    db_integrity: {
      expected_sessions: students.length,
      submitted_sessions: submittedSessions.length,
      expected_answers: students.length * questions.length,
      stored_answers: (dbAnswers ?? []).length,
      duplicate_answers: duplicates,
    },
  };
}

async function main() {
  const args = process.argv.slice(2);
  const baseUrlArg = args.find((a) => a.startsWith("--baseUrl="));
  const baseUrl = baseUrlArg
    ? baseUrlArg.slice("--baseUrl=".length)
    : "http://127.0.0.1:3005";

  const env = loadEnvLocal();
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY wajib ada di .env.local.");
  }

  const supabaseAdmin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const runId = Date.now().toString().slice(-6);
  const createdUserIds = [];
  let createdCourseId = null;

  try {
    console.log(`[load-test] Target server: ${baseUrl} (runId=${runId})`);
    const healthBefore = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    console.log("[load-test] Health before:", JSON.stringify(healthBefore));

    // Create temp lecturer
    const lecturerEmail = `lt_lec_${runId}@smartexam.test`;
    const lecturerPassword = `LtLec#${runId}`;
    const { data: lecAuth, error: lecErr } =
      await supabaseAdmin.auth.admin.createUser({
        email: lecturerEmail,
        password: lecturerPassword,
        email_confirm: true,
        user_metadata: {
          full_name: `Dosen LoadTest ${runId}`,
          role: "lecturer",
        },
      });
    if (lecErr || !lecAuth?.user) {
      throw new Error(`Failed creating temp lecturer: ${lecErr?.message}`);
    }
    const lecturerId = lecAuth.user.id;
    createdUserIds.push(lecturerId);
    await supabaseAdmin.from("users").upsert({
      id: lecturerId,
      full_name: `Dosen LoadTest ${runId}`,
      email: lecturerEmail,
      role: "lecturer",
      student_number: null,
    });

    // Create 50 temp students
    const students = [];
    for (let i = 1; i <= 50; i += 1) {
      const nim = `99${runId}${String(i).padStart(2, "0")}`;
      const email = `${nim}@student.smartexam.id`;
      students.push({ nim, email, fullName: `Mhs LoadTest ${i}` });
    }

    for (let i = 0; i < students.length; i += 10) {
      const batch = students.slice(i, i + 10);
      const createdBatch = await Promise.all(
        batch.map(async (st) => {
          const { data: au, error: err } =
            await supabaseAdmin.auth.admin.createUser({
              email: st.email,
              password: st.nim,
              email_confirm: true,
              user_metadata: {
                full_name: st.fullName,
                role: "student",
                student_number: st.nim,
              },
            });
          if (err || !au?.user) {
            throw new Error(`Failed creating student ${st.nim}: ${err?.message}`);
          }
          createdUserIds.push(au.user.id);
          return {
            id: au.user.id,
            full_name: st.fullName,
            email: st.email,
            role: "student",
            student_number: st.nim,
          };
        })
      );
      await supabaseAdmin.from("users").upsert(createdBatch, { onConflict: "id" });
    }

    // Create temp course + enroll 50 students + create published exam + 3 questions
    const { data: course, error: cErr } = await supabaseAdmin
      .from("courses")
      .insert({
        course_name: `Load Test Course ${runId}`,
        course_code: `LT-${runId}`,
        lecturer_id: lecturerId,
        description: "Temporary course for automated load testing",
      })
      .select("id")
      .single();
    if (cErr || !course) {
      throw new Error(`Failed creating temp course: ${cErr?.message}`);
    }
    createdCourseId = course.id;

    const studentUserIds = createdUserIds.slice(1);
    await supabaseAdmin.from("course_members").insert(
      studentUserIds.map((sid) => ({
        course_id: createdCourseId,
        student_id: sid,
        enrollment_status: "active",
      }))
    );

    const now = Date.now();
    const { data: exam, error: eErr } = await supabaseAdmin
      .from("exams")
      .insert({
        course_id: createdCourseId,
        title: `Ujian Load Test ${runId}`,
        description: "Automated concurrency test",
        instructions: "Jawab seluruh soal esai.",
        duration_minutes: 60,
        start_time: new Date(now - 60_000).toISOString(),
        end_time: new Date(now + 3_600_000).toISOString(),
        status: "ongoing",
      })
      .select("id")
      .single();
    if (eErr || !exam) {
      throw new Error(`Failed creating temp exam: ${eErr?.message}`);
    }

    const { data: questions, error: qErr } = await supabaseAdmin
      .from("questions")
      .insert([
        {
          exam_id: exam.id,
          question_text: "Jelaskan arsitektur client-server dan peran HTTP.",
          question_type: "essay",
          question_order: 1,
          weight: 30,
        },
        {
          exam_id: exam.id,
          question_text: "Jelaskan strategi optimasi query dan indexing di PostgreSQL.",
          question_type: "essay",
          question_order: 2,
          weight: 35,
        },
        {
          exam_id: exam.id,
          question_text: "Bagaimana mekanisme autosave menjaga konsistensi data?",
          question_type: "essay",
          question_order: 3,
          weight: 35,
        },
      ])
      .select("id, question_order")
      .order("question_order", { ascending: true });
    if (qErr || !questions?.length) {
      throw new Error(`Failed creating temp questions: ${qErr?.message}`);
    }

    const results = [];
    for (const count of [10, 25, 50]) {
      console.log(`[load-test] Running Stage: ${count} concurrent users...`);
      const stageResult = await runStage({
        stageName: `${count}_concurrent_users`,
        baseUrl,
        students: students.slice(0, count),
        lecturerCreds: { email: lecturerEmail, password: lecturerPassword },
        examId: exam.id,
        questions,
        supabaseAdmin,
      });
      results.push(stageResult);
    }

    const healthAfter = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    console.log(
      JSON.stringify(
        {
          health_before: healthBefore,
          stages: results,
          health_after: healthAfter,
        },
        null,
        2
      )
    );
  } finally {
    console.log("[load-test] Cleaning up temporary test data...");
    if (createdCourseId) {
      await supabaseAdmin.from("courses").delete().eq("id", createdCourseId);
    }
    for (let i = 0; i < createdUserIds.length; i += 10) {
      const batch = createdUserIds.slice(i, i + 10);
      await Promise.allSettled(
        batch.map((uid) => supabaseAdmin.auth.admin.deleteUser(uid))
      );
    }
    console.log(`[load-test] Cleanup finished (${createdUserIds.length} temp users removed).`);
  }
}

main().catch((err) => {
  console.error("[load-test] FATAL:", err);
  process.exit(1);
});
