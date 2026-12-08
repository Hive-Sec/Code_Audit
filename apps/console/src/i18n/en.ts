// Textos visíveis do console, em inglês (KAN-16, fase B). Objeto simples, sem
// biblioteca de i18n: as telas importam daqui em vez de espalhar literais.
// Telas antigas ainda guardam parte dos rótulos inline; elas migram para cá
// quando forem ligadas à API (fases C–E).

export const en = {
  app: {
    productName: "HIVE Console",
    loadFailed: "Failed to load the HIVE design system.",
    loading: "Loading…",
    unexpectedError: "Something went wrong. Reload the page to try again.",
  },
  nav: {
    label: "Main navigation",
    repositories: "Repositories",
    jobs: "Jobs",
    signedInAs: "Signed in as",
    logout: "Log out",
    lightTheme: "Switch to light theme",
    darkTheme: "Switch to dark theme",
  },
  banner: {
    defaultPassword: "The admin account still uses the default password",
    changeIt: "Change password",
  },
  login: {
    title: "Sign in",
    intro: "Sign in with your local HIVE account.",
    username: "Username",
    password: "Password",
    submit: "Sign in",
    submitting: "Signing in…",
    invalidCredentials: "Invalid username or password.",
    tooManyAttempts:
      "Too many failed sign-in attempts. Wait a few minutes and try again.",
    missingFields: "Enter your username and password.",
    genericError: "Sign-in failed. Try again.",
    sessionExpired: "Sign in to continue.",
  },
  changePassword: {
    title: "Change password",
    intro:
      "Your account still uses its initial password. Changing it is recommended; you can skip this step for now.",
    current: "Current password",
    next: "New password",
    confirm: "Confirm new password",
    hint: "At least 12 characters. It cannot be your username or “admin”.",
    submit: "Change password",
    submitting: "Changing…",
    skip: "Skip",
    mismatch: "The new password and its confirmation do not match.",
    missingFields: "Fill in all three fields.",
    genericError: "The password could not be changed. Try again.",
  },
  notFound: {
    title: "Not found",
    body: "This page does not exist.",
    back: "Go to repositories",
  },
  jobTabs: {
    label: "Job sections",
    stages: "Stages",
    findings: "Findings",
    report: "Report",
  },
  jobExecution: {
    jobTitle: (id: string) => `Job ${id}`,
    live: "Live stream",
    mode: "Mode:",
    repository: "Repository:",
    branch: "Branch:",
    commit: "Commit:",
    started: "Started:",
    stagesTitle: "Job stages",
    stagesLabel: "Audit stages",
    actionsTitle: "Execution actions",
    actionsHint:
      "The active stage and any stage at a gate open by default; completed stages stay collapsed.",
    timelineLabel: "Activity timeline",
    runnerTitle: "Runner terminal",
    runLogTitle: "Execution console (VPS B)",
  },
  repositories: {
    configureReview: "Configure review",
  },
  jobHistory: {
    open: "Open read-only",
  },
} as const;
