import type { SafeIdentity } from "../../shared/auth-contracts";
import type { BuzzerActivityView } from "../api/buzzer-activity-api.js";
import StudentBuzzerActivity from "../components/StudentBuzzerActivity.js";

interface StudentPageProps {
  identity: SafeIdentity;
  pageId?: string;
  activityView?: BuzzerActivityView | null;
  activityRecovering?: boolean;
  activityMessage?: string | null;
  onActivityRefresh?: () => void;
}

export default function StudentPage({ identity, pageId = "", activityView = null, activityRecovering = false, activityMessage = null, onActivityRefresh = () => undefined }: StudentPageProps) {
  const studentView = activityView?.role === "student" ? activityView : { role: "student" as const, activity: null };
  return (
    <StudentBuzzerActivity
      view={studentView}
      pageId={pageId}
      sessionId={identity.accountId}
      groupCode={identity.groupId ?? ""}
      recovering={activityRecovering}
      refreshMessage={activityMessage}
      onRefresh={onActivityRefresh}
    />
  );
}

