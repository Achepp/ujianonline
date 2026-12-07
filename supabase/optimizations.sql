-- Smart Exam Database Performance Optimizations (50+ Concurrent Users)
-- Idempotent script: safe to run and re-run in Supabase SQL Editor.

-- 1. Ensure answers.updated_at exists for latest-change detection
ALTER TABLE public.answers
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE public.answers
SET updated_at = COALESCE(last_saved_at, NOW())
WHERE updated_at IS NULL;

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

-- 2. Secondary Indexes for Hot Query Paths (Login, Exam Start, Autosave, Monitoring, Grading)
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
