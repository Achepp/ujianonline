-- Smart Exam PostgreSQL Schema & Row Level Security (RLS)
-- Idempotent script: safe to run and re-run in Supabase SQL Editor.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. users
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('student', 'lecturer')),
  student_number TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS avatar_url TEXT;

UPDATE public.users AS u
SET avatar_url = NULLIF(TRIM(au.raw_user_meta_data->>'avatar_url'), '')
FROM auth.users AS au
WHERE au.id = u.id
  AND u.avatar_url IS NULL
  AND NULLIF(TRIM(au.raw_user_meta_data->>'avatar_url'), '') IS NOT NULL;

-- 2. courses
CREATE TABLE IF NOT EXISTS public.courses (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  course_name TEXT NOT NULL,
  course_code TEXT UNIQUE NOT NULL,
  lecturer_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  description TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. course_members
CREATE TABLE IF NOT EXISTS public.course_members (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  enrollment_status TEXT NOT NULL DEFAULT 'active' CHECK (enrollment_status IN ('active', 'inactive')),
  UNIQUE (course_id, student_id)
);

-- 4. course_invitations (pre-registration enrollments by email)
CREATE TABLE IF NOT EXISTS public.course_invitations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  student_number TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (course_id, email)
);

-- 5. exams
CREATE TABLE IF NOT EXISTS public.exams (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  course_id UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  instructions TEXT DEFAULT '',
  duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes > 0),
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'published', 'ongoing', 'completed', 'archived')),
  monitoring_config JSONB NOT NULL DEFAULT '{"detectCopyPaste": true, "detectTabSwitch": true, "requireFullscreen": true}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. questions
CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  question_text TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'essay',
  question_order INTEGER NOT NULL DEFAULT 1,
  weight NUMERIC(5,2) NOT NULL DEFAULT 100
);

-- 7. rubrics (INTERNAL LECTURER ONLY - NEVER EXPOSED TO STUDENTS)
CREATE TABLE IF NOT EXISTS public.rubrics (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  criterion_name TEXT NOT NULL,
  description TEXT DEFAULT '',
  max_score NUMERIC(5,2) NOT NULL CHECK (max_score > 0),
  evaluation_guidelines TEXT DEFAULT ''
);

-- 8. exam_sessions
CREATE TABLE IF NOT EXISTS public.exam_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('not_started', 'in_progress', 'active', 'inactive', 'submitted', 'time_expired')),
  current_question_order INTEGER DEFAULT 1,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_id, student_id)
);

-- 9. answers
CREATE TABLE IF NOT EXISTS public.answers (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id UUID NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  answer_text TEXT NOT NULL DEFAULT '',
  last_saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at TIMESTAMPTZ,
  UNIQUE (session_id, question_id)
);

-- 10. activity_logs
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id UUID NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL,
  activity_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  severity TEXT NOT NULL DEFAULT 'low' CHECK (severity IN ('low', 'medium', 'high'))
);

-- 11. grades (INTERNAL LECTURER ONLY - STRICT ZERO LEAK TO STUDENTS)
CREATE TABLE IF NOT EXISTS public.grades (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id UUID UNIQUE NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  total_score NUMERIC(6,2) NOT NULL DEFAULT 0,
  grading_status TEXT NOT NULL DEFAULT 'pending' CHECK (grading_status IN ('pending', 'processing', 'ai_graded', 'needs_review', 'approved')),
  ai_feedback TEXT DEFAULT '',
  confidence NUMERIC(4,3) DEFAULT 0,
  reviewed_by UUID REFERENCES public.users(id),
  approved_at TIMESTAMPTZ
);

-- 12. grade_details (INTERNAL LECTURER ONLY)
CREATE TABLE IF NOT EXISTS public.grade_details (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  grade_id UUID NOT NULL REFERENCES public.grades(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  rubric_id UUID NOT NULL REFERENCES public.rubrics(id) ON DELETE CASCADE,
  score NUMERIC(5,2) NOT NULL DEFAULT 0,
  feedback TEXT DEFAULT ''
);

-- 13. audit_logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. student_notifications
CREATE TABLE IF NOT EXISTS public.student_notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sender_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  sender_name TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);

-- ============================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rubrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grade_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_notifications ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- SECURITY DEFINER HELPERS & RPCs
-- ============================================================

CREATE OR REPLACE FUNCTION public.is_course_lecturer(p_course_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.courses
    WHERE id = p_course_id AND lecturer_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_course_student(p_course_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.course_members
    WHERE course_id = p_course_id
      AND student_id = auth.uid()
      AND enrollment_status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_lecturer()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid() AND role = 'lecturer'
  );
$$;

CREATE OR REPLACE FUNCTION public.count_session_leave_activities(p_session_id UUID)
RETURNS INTEGER
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT COUNT(*)::INTEGER
      FROM public.activity_logs l
      JOIN public.exam_sessions s ON s.id = l.session_id
      WHERE l.session_id = p_session_id
        AND s.student_id = auth.uid()
        AND l.activity_type IN ('tab_switched', 'window_blur', 'fullscreen_exited')
    ),
    0
  );
$$;

CREATE OR REPLACE FUNCTION public.get_public_course_catalog()
RETURNS TABLE (
  id UUID,
  course_name TEXT,
  course_code TEXT,
  description TEXT,
  lecturer_id UUID,
  lecturer_name TEXT,
  exam_status TEXT,
  next_exam JSONB,
  enrolled_count INTEGER,
  exam_count INTEGER,
  created_at TIMESTAMPTZ
)
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    c.id,
    c.course_name,
    c.course_code,
    COALESCE(c.description, '') AS description,
    c.lecturer_id,
    COALESCE(u.full_name, 'Dosen Pengampu') AS lecturer_name,
    CASE
      WHEN ongoing_ex.id IS NOT NULL THEN 'Ujian berlangsung'
      WHEN published_ex.id IS NOT NULL THEN 'Ujian tersedia'
      ELSE 'Belum tersedia'
    END AS exam_status,
    CASE
      WHEN COALESCE(ongoing_ex.id, published_ex.id, any_ex.id) IS NOT NULL THEN
        jsonb_build_object(
          'id', COALESCE(ongoing_ex.id, published_ex.id, any_ex.id),
          'title', COALESCE(ongoing_ex.title, published_ex.title, any_ex.title),
          'start_time', COALESCE(ongoing_ex.start_time, published_ex.start_time, any_ex.start_time),
          'end_time', COALESCE(ongoing_ex.end_time, published_ex.end_time, any_ex.end_time),
          'duration_minutes', COALESCE(ongoing_ex.duration_minutes, published_ex.duration_minutes, any_ex.duration_minutes),
          'status', COALESCE(ongoing_ex.status, published_ex.status, any_ex.status)
        )
      ELSE NULL
    END AS next_exam,
    (
      SELECT COUNT(*)::INTEGER
      FROM public.course_members cm
      WHERE cm.course_id = c.id AND cm.enrollment_status = 'active'
    ) AS enrolled_count,
    (
      SELECT COUNT(*)::INTEGER
      FROM public.exams ex
      WHERE ex.course_id = c.id
    ) AS exam_count,
    c.created_at
  FROM public.courses c
  LEFT JOIN public.users u ON u.id = c.lecturer_id
  LEFT JOIN LATERAL (
    SELECT e.id, e.title, e.start_time, e.end_time, e.duration_minutes, e.status
    FROM public.exams e
    WHERE e.course_id = c.id AND e.status = 'ongoing'
    ORDER BY e.start_time ASC, e.created_at DESC
    LIMIT 1
  ) ongoing_ex ON true
  LEFT JOIN LATERAL (
    SELECT e.id, e.title, e.start_time, e.end_time, e.duration_minutes, e.status
    FROM public.exams e
    WHERE e.course_id = c.id AND e.status IN ('published', 'scheduled')
    ORDER BY e.start_time ASC, e.created_at DESC
    LIMIT 1
  ) published_ex ON true
  LEFT JOIN LATERAL (
    SELECT e.id, e.title, e.start_time, e.end_time, e.duration_minutes, e.status
    FROM public.exams e
    WHERE e.course_id = c.id AND e.status NOT IN ('draft', 'archived')
    ORDER BY e.start_time ASC, e.created_at DESC
    LIMIT 1
  ) any_ex ON true
  ORDER BY c.created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.claim_pending_invitations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID;
  v_email TEXT;
  v_role TEXT;
  v_claimed INTEGER := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT LOWER(email), role INTO v_email, v_role
  FROM public.users
  WHERE id = v_user_id;

  IF v_email IS NULL OR v_role <> 'student' THEN
    RETURN 0;
  END IF;

  INSERT INTO public.course_members (course_id, student_id, enrollment_status)
  SELECT ci.course_id, v_user_id, 'active'
  FROM public.course_invitations ci
  WHERE LOWER(ci.email) = v_email
  ON CONFLICT (course_id, student_id)
  DO UPDATE SET enrollment_status = 'active';

  GET DIAGNOSTICS v_claimed = ROW_COUNT;

  DELETE FROM public.course_invitations
  WHERE LOWER(email) = v_email;

  RETURN v_claimed;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_course_catalog() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_session_leave_activities(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_pending_invitations() TO authenticated;

-- Sync new auth.users signups into public.users & claim course invitations
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_full_name TEXT;
  v_student_number TEXT;
  v_avatar_url TEXT;
BEGIN
  v_role := CASE
    WHEN NEW.raw_user_meta_data->>'role' = 'lecturer' THEN 'lecturer'
    ELSE 'student'
  END;

  v_full_name := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
    split_part(COALESCE(NEW.email, 'Pengguna'), '@', 1)
  );

  v_student_number := NULLIF(TRIM(NEW.raw_user_meta_data->>'student_number'), '');
  v_avatar_url := NULLIF(TRIM(NEW.raw_user_meta_data->>'avatar_url'), '');

  INSERT INTO public.users (id, full_name, email, role, student_number, avatar_url)
  VALUES (NEW.id, v_full_name, LOWER(NEW.email), v_role, v_student_number, v_avatar_url)
  ON CONFLICT (id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        email = EXCLUDED.email,
        role = EXCLUDED.role,
        student_number = COALESCE(EXCLUDED.student_number, public.users.student_number),
        avatar_url = COALESCE(EXCLUDED.avatar_url, public.users.avatar_url);

  IF v_role = 'student' AND NEW.email IS NOT NULL THEN
    INSERT INTO public.course_members (course_id, student_id, enrollment_status)
    SELECT ci.course_id, NEW.id, 'active'
    FROM public.course_invitations ci
    WHERE LOWER(ci.email) = LOWER(NEW.email)
    ON CONFLICT (course_id, student_id)
    DO UPDATE SET enrollment_status = 'active';

    DELETE FROM public.course_invitations
    WHERE LOWER(email) = LOWER(NEW.email);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ============================================================
-- RLS POLICIES (Idempotent drop + create)
-- ============================================================

-- users
DROP POLICY IF EXISTS "users_read_self" ON public.users;
DROP POLICY IF EXISTS "users_read_lecturers" ON public.users;
DROP POLICY IF EXISTS "users_lecturer_read_students" ON public.users;
DROP POLICY IF EXISTS "users_insert_self" ON public.users;
DROP POLICY IF EXISTS "users_update_self" ON public.users;

CREATE POLICY "users_read_self" ON public.users
  FOR SELECT USING (id = auth.uid());

CREATE POLICY "users_read_lecturers" ON public.users
  FOR SELECT USING (role = 'lecturer');

CREATE POLICY "users_lecturer_read_students" ON public.users
  FOR SELECT USING (public.is_lecturer() AND role = 'student');

CREATE POLICY "users_insert_self" ON public.users
  FOR INSERT WITH CHECK (id = auth.uid());

CREATE POLICY "users_update_self" ON public.users
  FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- courses
DROP POLICY IF EXISTS "courses_read_catalog" ON public.courses;
DROP POLICY IF EXISTS "courses_lecturer_manage" ON public.courses;
DROP POLICY IF EXISTS "courses_lecturer_insert" ON public.courses;
DROP POLICY IF EXISTS "courses_lecturer_update" ON public.courses;
DROP POLICY IF EXISTS "courses_lecturer_delete" ON public.courses;

CREATE POLICY "courses_read_catalog" ON public.courses
  FOR SELECT USING (true);

CREATE POLICY "courses_lecturer_insert" ON public.courses
  FOR INSERT WITH CHECK (lecturer_id = auth.uid() AND public.is_lecturer());

CREATE POLICY "courses_lecturer_update" ON public.courses
  FOR UPDATE USING (lecturer_id = auth.uid()) WITH CHECK (lecturer_id = auth.uid());

CREATE POLICY "courses_lecturer_delete" ON public.courses
  FOR DELETE USING (lecturer_id = auth.uid());

-- course_members
DROP POLICY IF EXISTS "course_members_student_read" ON public.course_members;
DROP POLICY IF EXISTS "course_members_lecturer_manage" ON public.course_members;

CREATE POLICY "course_members_student_read" ON public.course_members
  FOR SELECT USING (student_id = auth.uid() OR public.is_course_lecturer(course_id));

CREATE POLICY "course_members_lecturer_manage" ON public.course_members
  FOR ALL USING (public.is_course_lecturer(course_id))
  WITH CHECK (public.is_course_lecturer(course_id));

-- course_invitations
DROP POLICY IF EXISTS "course_invitations_lecturer_manage" ON public.course_invitations;

CREATE POLICY "course_invitations_lecturer_manage" ON public.course_invitations
  FOR ALL USING (public.is_course_lecturer(course_id))
  WITH CHECK (public.is_course_lecturer(course_id));

-- exams
DROP POLICY IF EXISTS "exams_student_read" ON public.exams;
DROP POLICY IF EXISTS "exams_lecturer_manage" ON public.exams;

CREATE POLICY "exams_student_read" ON public.exams
  FOR SELECT USING (
    public.is_course_lecturer(course_id)
    OR (public.is_course_student(course_id) AND status IN ('published', 'ongoing', 'completed'))
  );

CREATE POLICY "exams_lecturer_manage" ON public.exams
  FOR ALL USING (public.is_course_lecturer(course_id))
  WITH CHECK (public.is_course_lecturer(course_id));

-- questions
DROP POLICY IF EXISTS "questions_read" ON public.questions;
DROP POLICY IF EXISTS "questions_lecturer_manage" ON public.questions;

CREATE POLICY "questions_read" ON public.questions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND (
        public.is_course_lecturer(e.course_id)
        OR (public.is_course_student(e.course_id) AND e.status IN ('published', 'ongoing', 'completed'))
      )
    )
  );

CREATE POLICY "questions_lecturer_manage" ON public.questions
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND public.is_course_lecturer(e.course_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- rubrics: LECTURER ONLY (Rule 5: Mahasiswa tidak boleh membaca rubrik internal)
DROP POLICY IF EXISTS "rubrics_lecturer_only" ON public.rubrics;

CREATE POLICY "rubrics_lecturer_only" ON public.rubrics
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.questions q
      JOIN public.exams e ON e.id = q.exam_id
      WHERE q.id = question_id AND public.is_course_lecturer(e.course_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.questions q
      JOIN public.exams e ON e.id = q.exam_id
      WHERE q.id = question_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- exam_sessions
DROP POLICY IF EXISTS "sessions_student_own" ON public.exam_sessions;
DROP POLICY IF EXISTS "sessions_lecturer_read" ON public.exam_sessions;
DROP POLICY IF EXISTS "sessions_lecturer_update" ON public.exam_sessions;

CREATE POLICY "sessions_student_own" ON public.exam_sessions
  FOR ALL USING (student_id = auth.uid())
  WITH CHECK (student_id = auth.uid());

CREATE POLICY "sessions_lecturer_read" ON public.exam_sessions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND public.is_course_lecturer(e.course_id)
    )
  );

CREATE POLICY "sessions_lecturer_update" ON public.exam_sessions
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND public.is_course_lecturer(e.course_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- answers
DROP POLICY IF EXISTS "answers_student_own" ON public.answers;
DROP POLICY IF EXISTS "answers_lecturer_read" ON public.answers;
DROP POLICY IF EXISTS "answers_lecturer_update" ON public.answers;

CREATE POLICY "answers_student_own" ON public.answers
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      WHERE s.id = session_id AND s.student_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      WHERE s.id = session_id AND s.student_id = auth.uid()
    )
  );

CREATE POLICY "answers_lecturer_read" ON public.answers
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      JOIN public.exams e ON e.id = s.exam_id
      WHERE s.id = session_id AND public.is_course_lecturer(e.course_id)
    )
  );

CREATE POLICY "answers_lecturer_update" ON public.answers
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      JOIN public.exams e ON e.id = s.exam_id
      WHERE s.id = session_id AND public.is_course_lecturer(e.course_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      JOIN public.exams e ON e.id = s.exam_id
      WHERE s.id = session_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- activity_logs
DROP POLICY IF EXISTS "activity_logs_student_insert" ON public.activity_logs;
DROP POLICY IF EXISTS "activity_logs_lecturer_read" ON public.activity_logs;

CREATE POLICY "activity_logs_student_insert" ON public.activity_logs
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      WHERE s.id = session_id AND s.student_id = auth.uid()
    )
  );

CREATE POLICY "activity_logs_lecturer_read" ON public.activity_logs
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      JOIN public.exams e ON e.id = s.exam_id
      WHERE s.id = session_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- grades: STRICT LECTURER ONLY (Rule 4: Mahasiswa tidak boleh membaca tabel grades)
DROP POLICY IF EXISTS "grades_lecturer_only" ON public.grades;

CREATE POLICY "grades_lecturer_only" ON public.grades
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      JOIN public.exams e ON e.id = s.exam_id
      WHERE s.id = session_id AND public.is_course_lecturer(e.course_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exam_sessions s
      JOIN public.exams e ON e.id = s.exam_id
      WHERE s.id = session_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- grade_details: STRICT LECTURER ONLY
DROP POLICY IF EXISTS "grade_details_lecturer_only" ON public.grade_details;

CREATE POLICY "grade_details_lecturer_only" ON public.grade_details
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.grades g
      JOIN public.exam_sessions s ON s.id = g.session_id
      JOIN public.exams e ON e.id = s.exam_id
      WHERE g.id = grade_id AND public.is_course_lecturer(e.course_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.grades g
      JOIN public.exam_sessions s ON s.id = g.session_id
      JOIN public.exams e ON e.id = s.exam_id
      WHERE g.id = grade_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- audit_logs
DROP POLICY IF EXISTS "audit_logs_lecturer_read" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_read_own" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_own" ON public.audit_logs;

CREATE POLICY "audit_logs_read_own" ON public.audit_logs
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY "audit_logs_insert_own" ON public.audit_logs
  FOR INSERT WITH CHECK (user_id = auth.uid());

-- student_notifications
DROP POLICY IF EXISTS "student_notifications_student_read" ON public.student_notifications;
DROP POLICY IF EXISTS "student_notifications_student_update" ON public.student_notifications;
DROP POLICY IF EXISTS "student_notifications_lecturer_manage" ON public.student_notifications;

CREATE POLICY "student_notifications_student_read" ON public.student_notifications
  FOR SELECT USING (student_id = auth.uid());

CREATE POLICY "student_notifications_student_update" ON public.student_notifications
  FOR UPDATE USING (student_id = auth.uid())
  WITH CHECK (student_id = auth.uid());

CREATE POLICY "student_notifications_lecturer_manage" ON public.student_notifications
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND public.is_course_lecturer(e.course_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.exams e
      WHERE e.id = exam_id AND public.is_course_lecturer(e.course_id)
    )
  );

-- Enable Realtime on live monitoring & notification tables
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.exam_sessions;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.activity_logs;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.answers;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.student_notifications;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.users;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ============================================================
-- PERFORMANCE INDEXES & UPDATED_AT TRACKING (50+ CONCURRENT USERS)
-- ============================================================

ALTER TABLE public.answers
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE OR REPLACE FUNCTION public.touch_answer_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_answers_updated_at ON public.answers;
CREATE TRIGGER trg_answers_updated_at
  BEFORE INSERT OR UPDATE ON public.answers
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_answer_updated_at();

CREATE INDEX IF NOT EXISTS idx_users_student_number
  ON public.users (student_number)
  WHERE student_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_role
  ON public.users (role);

CREATE INDEX IF NOT EXISTS idx_courses_lecturer_id
  ON public.courses (lecturer_id);

CREATE INDEX IF NOT EXISTS idx_course_members_student_status
  ON public.course_members (student_id, enrollment_status);

CREATE INDEX IF NOT EXISTS idx_course_members_course_status
  ON public.course_members (course_id, enrollment_status);

CREATE INDEX IF NOT EXISTS idx_exams_course_status_start
  ON public.exams (course_id, status, start_time);

CREATE INDEX IF NOT EXISTS idx_questions_exam_order
  ON public.questions (exam_id, question_order);

CREATE INDEX IF NOT EXISTS idx_rubrics_question_id
  ON public.rubrics (question_id);

CREATE INDEX IF NOT EXISTS idx_exam_sessions_student_exam
  ON public.exam_sessions (student_id, exam_id);

CREATE INDEX IF NOT EXISTS idx_exam_sessions_exam_status
  ON public.exam_sessions (exam_id, status);

CREATE INDEX IF NOT EXISTS idx_answers_session_saved
  ON public.answers (session_id, last_saved_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_logs_session_occurred
  ON public.activity_logs (session_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_logs_session_type
  ON public.activity_logs (session_id, activity_type);

CREATE INDEX IF NOT EXISTS idx_student_notifications_student_unread
  ON public.student_notifications (student_id, created_at ASC)
  WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_student_notifications_exam_created
  ON public.student_notifications (exam_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_grade_details_grade_id
  ON public.grade_details (grade_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_user_created
  ON public.audit_logs (user_id, created_at DESC);

-- ============================================================
-- STORAGE BUCKET & RLS POLICIES (AVATARS)
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'avatars',
  'avatars',
  true,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "avatars_public_read" ON storage.objects;
DROP POLICY IF EXISTS "avatars_user_insert_own" ON storage.objects;
DROP POLICY IF EXISTS "avatars_user_update_own" ON storage.objects;
DROP POLICY IF EXISTS "avatars_user_delete_own" ON storage.objects;

CREATE POLICY "avatars_public_read" ON storage.objects
  FOR SELECT
  USING (bucket_id = 'avatars');

CREATE POLICY "avatars_user_insert_own" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "avatars_user_update_own" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "avatars_user_delete_own" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
