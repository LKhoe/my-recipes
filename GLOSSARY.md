# Glossary

The words this repo's code and docs use for its own concepts. Architecture reviews name modules
after these. Entries are alphabetical.

**Cook photo**: a circle member's "I made this" photo of a finished dish, shown in the recipe's
gallery to signed-in users only. Stored under `recipes/{recipeId}/cooked/`; only its uploader can
remove it.

**Photo store**: `lib/services/photo-store.ts`, the one module that owns recipe photos and cook
photos: limits, bucket keys, visibility (read from the key), external vs re-hosted URLs, files and
DB rows, and serving them through `/api/uploads`. Built on two seams: storage (S3/Garage or
in-memory) and the remote image fetch (`safeFetch` or a fake).

**Recipe photo**: one of a recipe's own photos (the first is the cover), public like the recipe
page. Either an upload/download re-hosted in the bucket under `recipes/{recipeId}/`, or an allowed
CDN URL (YouTube thumbnails) stored as-is.
