import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      ".worktrees/**",
      ".claude/worktrees/**",
      "**/node_modules/**",
      "**/dist/**",
      "**/dist-electron/**",
      "**/out/**",
      "**/release/**",
      "scripts/**",
      "world/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
);
