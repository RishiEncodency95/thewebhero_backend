export function isExcludedPortfolioPath(path: string | null | undefined): boolean {
  return /^\/?portfolio\/+(?:citycalls|helpnow)(?:-|\/|$)/i.test(path?.trim() ?? "");
}
