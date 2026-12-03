# Glossary

The words this repo's code and docs use for its own concepts. Architecture reviews name modules
after these.

**Kitchen session**: the household's single active recipe, its scale factor and current step, as
seen by the Echo (the Alexa skill) and web cook mode. One `kitchen_state` row for the whole circle,
owned by `lib/services/kitchen-session.ts`; "send to kitchen" starts one. Servings are derived from
the factor for display. The Echo's mute flag shares the row but is not part of the session.
