-- The kitchen stores a scale factor instead of servings (DECISIONS.md, 2026-12-03): ×2 also works
-- for recipes without servings, and the servings shown are derived (recipe servings × factor).
-- Existing rows keep their scaling: override ÷ recipe servings, 1 when either is missing.
ALTER TABLE "kitchen_state" ADD COLUMN "scale_factor" numeric DEFAULT 1 NOT NULL;--> statement-breakpoint
UPDATE "kitchen_state" SET "scale_factor" = "kitchen_state"."servings_override"::numeric / "recipe"."servings"
FROM "recipe"
WHERE "recipe"."id" = "kitchen_state"."active_recipe_id"
  AND "kitchen_state"."servings_override" > 0
  AND "recipe"."servings" > 0;--> statement-breakpoint
ALTER TABLE "kitchen_state" DROP COLUMN "servings_override";
