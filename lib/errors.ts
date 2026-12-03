// Error classes the API's one error map (lib/api/route.ts) recognises, kept in a module with no
// dependencies so the map doesn't pull sharp or youtubei.js into every route. The services that
// throw them re-export them, so callers import them from there as before.

/** An upload or image URL the photo store refuses (type, size, unreachable URL) → 400. */
export class ImageValidationError extends Error {}

/** A YouTube playlist that can't be read (private, missing, YouTube refused) → 422. */
export class YouTubePlaylistError extends Error {}
