import type { AppUpdateState } from "../../shared/updateTypes";
import { useI18n } from "../i18n";

type MainUpdateButtonProps = {
  state: AppUpdateState | null;
  busy: boolean;
  onInstall: () => void;
} & (
  | { onOpenMaintenance: () => void; onCheck?: never; onDownload?: never }
  | { onOpenMaintenance?: never; onCheck: () => void; onDownload: () => void }
);

function formatPercent(value: number | null): string | null {
  return value == null ? null : `${Math.round(value)}%`;
}

export function MainUpdateButton({
  state,
  busy,
  onOpenMaintenance,
  onCheck,
  onDownload,
  onInstall,
}: MainUpdateButtonProps) {
  const { t } = useI18n();

  if (!state?.supported) {
    return null;
  }

  let label: string | null = null;
  let tone = "neutral";
  let onClick = onOpenMaintenance;

  if (state.phase === "available" && (state.availableVersion || onDownload)) {
    label = state.availableVersion
      ? t("update.main.available", { version: state.availableVersion })
      : t("update.download");
    onClick = onDownload ?? onOpenMaintenance;
  } else if (state.phase === "downloading") {
    const percent = formatPercent(state.downloadPercent);
    label = percent
      ? t("update.main.downloading", { percent })
      : t("update.main.downloadingNoPercent");
  } else if (state.phase === "downloaded") {
    label = t("update.main.downloaded");
    onClick = onInstall;
  } else if (state.phase === "error") {
    label = t(onCheck ? "update.retry" : "update.main.error");
    tone = "error";
    onClick = onCheck ?? onOpenMaintenance;
  } else if (onCheck) {
    label = t(state.phase === "checking" ? "update.checking" : "update.check");
    onClick = onCheck;
  }

  if (!label) {
    return null;
  }

  return (
    <button
      type="button"
      className={`app-update-button app-update-button--${tone}`}
      disabled={onCheck
        ? busy || state.phase === "checking" || state.phase === "downloading"
        : busy && state.phase !== "error"}
      title={onCheck && state.phase === "error" ? state.errorMessage ?? undefined : undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
