/**
 * KS Sentinel 2.0 — Notification Event Label & Formatting Utilities
 * Phase 3 / P3-2: Complete EventTypes coverage for NotificationCenter
 */

export const EVENT_LABELS = {
  APP_OPENED: 'Application Opened',
  APP_CLOSED: 'Application Closed',
  WINDOW_FOCUSED: 'Window Focused',
  WINDOW_MINIMIZED: 'Window Minimized',
  WINDOW_RESTORED: 'Window Restored',
  WINDOW_MAXIMIZED: 'Window Maximized',
  COMMAND_EXECUTED: 'Command Executed',
  WORKSPACE_CREATED: 'Workspace Created',
  WORKSPACE_OPENED: 'Workspace Opened',
  WORKSPACE_CLOSED: 'Workspace Closed',
  WORKSPACE_SWITCHED: 'Workspace Switched',
  WORKSPACE_UPDATED: 'Workspace Updated',
  WORKSPACE_DELETED: 'Workspace Deleted',
  PROJECT_CREATED: 'Project Created',
  PROJECT_OPENED: 'Project Opened',
  PROJECT_CLOSED: 'Project Closed',
  PROJECT_SWITCHED: 'Project Switched',
  PROJECT_UPDATED: 'Project Updated',
  PROJECT_DELETED: 'Project Deleted',
  FILE_MANAGER_OPENED: 'File Manager Opened',
  DIRECTORY_NAVIGATED: 'Directory Navigated',
  FILE_PREVIEWED: 'File Previewed',
  FILE_ACCESS_DENIED: 'File Access Denied',
  POLICY_MODE_UPDATED: 'Policy Mode Updated',
  BROKER_REQUEST_APPROVED: 'Broker Request Approved',
  BROKER_REQUEST_REJECTED: 'Broker Request Rejected',
  MACHINE_ENROLLED: 'Machine Enrolled',
  MACHINE_REVOKED: 'Machine Revoked',
  GIT_ACTION_QUEUED: 'Git Action Queued',
  GIT_ACTION_EXECUTED: 'Git Action Executed',
  AI_CHAT_COMPLETED: 'AI Analysis Completed'
};

export function getEventDescription(event) {
  const label = EVENT_LABELS[event?.type] || event?.type || 'Event';
  const payload = event?.payload || {};
  const detail =
    payload.title ||
    payload.name ||
    payload.filePath ||
    payload.path ||
    payload.subPath ||
    payload.appId ||
    payload.command ||
    payload.error ||
    '';
  return detail ? `${label}: ${detail}` : label;
}
