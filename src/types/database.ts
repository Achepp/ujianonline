export type UserRole = "student" | "lecturer";

export type ExamStatus =
  | "draft"
  | "scheduled"
  | "published"
  | "ongoing"
  | "completed"
  | "archived";

export type SessionStatus =
  | "not_started"
  | "in_progress"
  | "active"
  | "inactive"
  | "submitted"
  | "time_expired";

export type ActivitySeverity = "low" | "medium" | "high";

export type GradingStatus =
  | "pending"
  | "processing"
  | "ai_graded"
  | "needs_review"
  | "approved";

export interface User {
  id: string;
  full_name: string;
  email: string;
  role: UserRole;
  student_number?: string | null;
  avatar_url?: string | null;
  created_at: string;
}

export type PublicUser = User;

export interface Course {
  id: string;
  course_name: string;
  course_code: string;
  lecturer_id: string;
  description: string;
  created_at: string;
}

export interface CourseMember {
  id: string;
  course_id: string;
  student_id: string;
  enrollment_status: "active" | "inactive";
}

export interface CourseInvitation {
  id: string;
  course_id: string;
  email: string;
  full_name: string;
  student_number: string;
  created_at: string;
}

export interface MonitoringConfig {
  detectCopyPaste: boolean;
  detectTabSwitch: boolean;
  requireFullscreen: boolean;
}

export interface Exam {
  id: string;
  course_id: string;
  title: string;
  description: string;
  instructions: string;
  duration_minutes: number;
  start_time: string;
  end_time: string;
  status: ExamStatus;
  monitoring_config: MonitoringConfig;
  created_at: string;
}

export interface Question {
  id: string;
  exam_id: string;
  question_text: string;
  question_type: "essay";
  question_order: number;
  weight: number;
}

export interface Rubric {
  id: string;
  question_id: string;
  criterion_name: string;
  description: string;
  max_score: number;
  evaluation_guidelines: string;
}

export interface ExamSession {
  id: string;
  exam_id: string;
  student_id: string;
  started_at: string;
  submitted_at: string | null;
  expires_at: string;
  status: SessionStatus;
  current_question_order: number;
  last_active_at: string;
}

export interface Answer {
  id: string;
  session_id: string;
  question_id: string;
  answer_text: string;
  last_saved_at: string;
  submitted_at: string | null;
}

export interface ActivityLog {
  id: string;
  session_id: string;
  activity_type: string;
  activity_details: Record<string, unknown>;
  occurred_at: string;
  severity: ActivitySeverity;
}

export interface Grade {
  id: string;
  session_id: string;
  total_score: number;
  grading_status: GradingStatus;
  ai_feedback: string;
  confidence: number;
  reviewed_by: string | null;
  approved_at: string | null;
}

export interface GradeDetail {
  id: string;
  grade_id: string;
  question_id: string;
  rubric_id: string;
  score: number;
  feedback: string;
}

export interface AuditLog {
  id: string;
  user_id: string;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface StudentNotification {
  id: string;
  exam_id: string;
  student_id: string;
  sender_id: string;
  sender_name: string;
  message: string;
  created_at: string;
  read_at: string | null;
}
