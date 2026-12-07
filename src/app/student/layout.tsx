import { StudentNotificationPopup } from "@/components/student/StudentNotificationPopup";

export default function StudentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {children}
      <StudentNotificationPopup />
    </>
  );
}
