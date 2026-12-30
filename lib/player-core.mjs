/* ESM adapter for the classic-script player core used by index.html.
   The checkout uses "type": "module", so the UMD file is evaluated for its
   global side effect and this module exposes typed-by-convention named imports
   to serverless code and tests. */
import '../js/player-core.js';

const core = globalThis.MXPlayerCore;
if (!core) throw new Error('MIZANFLIX player core failed to initialize');

export const {
  normalizeTitle,
  titleKey,
  cleanRating,
  hasRating,
  contentKey,
  dedupeHistory,
  safeStorageKey,
  historyKey,
  nextWatchHistory,
  normalizeHistoryMap,
  contentBaseKey,
  sameContent,
  findHistoryEntry,
  findLatestHistoryEntry,
  releaseKey,
  episodeCodeCoordinates,
  episodeCoordinates,
  episodeIdentity,
  youtubeCacheKey,
  episodeCoordinatesFromTitle,
  episodeMatchStatus,
  buildYouTubeQueries,
  isUnofficialCandidate,
  normalizeChannel,
  channelLockFrom,
  channelMatchStatus,
  filterYouTubeCandidates,
  parseViewsCount,
  scoreYouTubeCandidate,
  rankYouTubeCandidates,
  extractYouTubeId,
  buildEpisodeCatalog,
  nextEpisodeCoordinate,
  streamFixKey,
  chooseCanonicalFix,
  applyStreamFix
} = core;

export default core;
