import type { AppUpdateState } from "../../shared/updateTypes";
import { useI18n } from "../i18n";

type MainUpdateButtonProps = {
  state: AppUpdateState | null;
  busy: boolean;
  onInstall: () => void;
} & (
  | { onOpenMaintenance: () => void; onDownload?: never }
  | { onOpenMaintenance?: never; onDownload: () => void }
);

function formatPercent(value: number | null): string | null {
  return value == null ? null : `${Math.round(value)}%`;
}

export function MainUpdateButton({
  state,
  busy,
  onOpenMaintenance,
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

  if (state.phase === "available" && state.availableVersion) {
    label = t("update.main.available", { version: state.availableVersion });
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
    if (onDownload && (!state.availableVersion || state.availableVersion === state.skippedVersion)) return null;
    label = t(onDownload ? "update.retry" : "update.main.error");
    tone = "error";
    onClick = onDownload ?? onOpenMaintenance;
  }

  if (!label) {
    return null;
  }

  return (
    <button
      type="button"
      className={`app-update-button app-update-button--${tone}`}
      disabled={onDownload ? busy || state.phase === "downloading" : busy && state.phase !== "error"}
      title={onDownload && state.phase === "error" ? state.errorMessage ?? undefined : undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
