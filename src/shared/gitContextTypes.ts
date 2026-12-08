export type ProjectGitStatus = {
  projectPath: string;
  isGitRepo: boolean;
  branch?: string;
  isWorktree: boolean;
  dirtyCount: number;
  dirtyFiles: string[];
  checkedAt: number;
};

export type ProjectDailyGitActivity = {
  projectPath: string;
  dayKey: string; // Local YYYY-MM-DD
  commitCount: number;
  filesChanged: number;
  insertions: number;
  deletions: number;
  latestSubjects: string[];
};
