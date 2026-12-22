/**
 * KS Sentinel 2.0 — Shared Formatting Utilities
 * Phase 5 / P5-1
 */

export function formatBytes(bytes, nullFallback = '0 B') {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) {
    return nullFallback;
  }
  const num = Number(bytes);
  if (num === 0) return '0 B';
  if (num < 0) return nullFallback;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(num) / Math.log(1024)));
  const scaled = num / Math.pow(1024, i);
  return `${scaled.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatUptime(seconds) {
  const num = Number(seconds);
  if (!seconds || Number.isNaN(num) || num <= 0) return '0m';
  const days = Math.floor(num / 86400);
  const hours = Math.floor((num % 86400) / 3600);
  const minutes = Math.floor((num % 3600) / 60);
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);
  return parts.join(' ');
}
