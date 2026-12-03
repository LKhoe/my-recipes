# Glossary

The words this repo's code and docs use for its own concepts. Architecture reviews name modules
after these. Entries are alphabetical.

**Cook photo**: a circle member's "I made this" photo of a finished dish, shown in the recipe's
gallery to signed-in users only. Stored under `recipes/{recipeId}/cooked/`; only its uploader can
remove it.

**Kitchen session**: the household's single active recipe, its scale factor and current step, as
seen by the Echo (the Alexa skill) and web cook mode. One `kitchen_state` row for the whole circle,
owned by `lib/services/kitchen-session.ts`; "send to kitchen" starts one. Servings are derived from
the factor for display. The Echo's mute flag shares the row but is not part of the session.

**Photo store**: `lib/services/photo-store.ts`, the one module that owns recipe photos and cook
photos: limits, bucket keys, visibility (read from the key), external vs re-hosted URLs, files and
DB rows, and serving them through `/api/uploads`. Built on two seams: storage (S3/Garage or
in-memory) and the remote image fetch (`safeFetch` or a fake).

**Recipe access**: `lib/services/recipe-access.ts`, the one module that says whether a member may
act on a recipe: `requireRecipe(user, recipeId, level)` with the levels `view`, `edit`,
`authorOnly` and `personal`. A missing or soft-deleted recipe is "not found" (404) at every level.
API routes reach it through `route()` (`lib/api/route.ts`), whose error map turns its refusals into
404 / 403.

**Recipe photo**: one of a recipe's own photos (the first is the cover), public like the recipe
page. Either an upload/download re-hosted in the bucket under `recipes/{recipeId}/`, or an allowed
CDN URL (YouTube thumbnails) stored as-is.
