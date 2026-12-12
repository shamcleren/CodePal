import { useI18n } from "../i18n";
import type { SessionProjectGroup } from "../projectGroups";

export type ProjectFilter = {
  groups: SessionProjectGroup[];
  selected?: SessionProjectGroup;
  onChange: (key: string) => void;
};

export function SessionProjects({ filter, compact = false }: { filter: ProjectFilter; compact?: boolean }) {
  const { t } = useI18n();
  const { groups, selected, onChange } = filter;
  if (groups.length < 2) return null;
  const all = t("tokenStats.filterAllProjects");
  const label = t("dashboard.projectFilter");
  if (compact) {
    return (
      <select className="session-project-select" aria-label={label}
        value={selected?.key ?? ""} onChange={(event) => onChange(event.target.value)}>
        <option value="">{all}</option>
        {groups.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}
      </select>
    );
  }

  return (
    <div className="session-projects" role="group" aria-label={label}>
      <button type="button" className="session-projects__all" aria-pressed={!selected} onClick={() => onChange("")}>
        <span>{all}</span>
        {selected ? <span aria-hidden="true">×</span> : <span>{groups.length}</span>}
      </button>
      <div className="session-projects__list">
        {groups.map(({ key, name, path, sessions }) => (
          <button type="button" className="session-projects__item" key={key}
            title={path ?? name} aria-pressed={key === selected?.key}
            onClick={() => onChange(selected?.key === key ? "" : key)}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z" />
            </svg>
            <span>{name}</span><small>{sessions.length}</small>
          </button>
        ))}
      </div>
    </div>
  );
}
