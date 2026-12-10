export function normalizeBoardSessionTitle(value) {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : null;
}

export function selectBoardTitleForAnalysis(analysis, sessions) {
  if (!analysis || analysis.id == null || !Array.isArray(sessions)) {
    return null;
  }

  return sessions.find((item) => item?.result?.id === analysis.id)
    ?.lessonBoardTitle ?? null;
}

export function upsertBoardSession(sessions, newSession, requestedTitle) {
  const items = Array.isArray(sessions) ? sessions : [];
  const analysisId = newSession?.result?.id;
  const existing = items.find((item) => item?.result?.id === analysisId);

  const lessonBoardTitle = requestedTitle === undefined
    ? normalizeBoardSessionTitle(existing?.lessonBoardTitle)
    : normalizeBoardSessionTitle(requestedTitle);

  return [
    { ...newSession, lessonBoardTitle },
    ...items.filter((item) => item?.result?.id !== analysisId)
  ];
}