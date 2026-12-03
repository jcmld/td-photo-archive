# TD Photo Archive — Reference API (draft for Phase 5)

Status: **draft contract**. The core call (`search_photos`) already exists and is used by the app itself; the TD-app conveniences below are designed, not built.

Other TD applications (TD LED, TD Projection, TD Audio, TD Lighting, TD Planner) read reference photos **from the archive**. They never store their own copies.

## Authentication

Same Supabase project and user account. A TD app signs the user in with Supabase Auth (email/password or magic link) and sends the user's access token. Row-level security applies exactly as in the archive. No shared secrets. Phase 5 will add single sign-on between TD apps (one sign-in, shared session per device).

## 1. Search photos — available now

`POST {SUPABASE_URL}/rest/v1/rpc/search_photos`
Headers: `apikey: <anon key>`, `Authorization: Bearer <user access token>`

```json
{
  "p_workspace": "<workspace uuid>",
  "p_query": "curved ROE LED wall",
  "p_filters": { "department_ids": ["<LED dept uuid>"], "manufacturer": "ROE", "venue_id": "<uuid>", "phases": ["installation"] },
  "p_sort": "relevance",
  "p_limit": 24,
  "p_offset": 0
}
```

Response: array of `{ photo, match_reasons, score, total_count }`. `photo.thumbnail_path` / `photo.storage_path` are storage object paths. Turn them into short-lived URLs with:

`POST {SUPABASE_URL}/storage/v1/object/sign/photo-archive` → `{ "expiresIn": 3600, "paths": ["…/r1_thumb.jpg"] }`

Filter keys: `event_ids[]`, `event_family_id`, `client`, `venue_id`, `room_id`, `event_space_id`, `department_ids[]` (includes subcategories), `equipment_id`, `manufacturer`, `model`, `phases[]`, `rating_min`, `verification[]`, `favorites`, `confidentiality[]`, `date_from`, `date_to`, `unclassified`, `archive_status`.

The workspace id comes from `select workspace_id from workspace_members where user_id = auth.uid()`, or from `bootstrap_workspace()`, which returns the existing id.

## 2. Planned convenience calls (Phase 5)

| Call | For | Behaviour |
|---|---|---|
| `td_reference_led(manufacturer?, model?, support?: 'ground'\|'flown', curved?: bool)` | TD LED | LED-department photos, filtered by equipment record / configuration text |
| `td_reference_projection(manufacturer?, model?, mounting?: 'stack'\|'flown'\|'tower')` | TD Projection | projector + lens configurations, stacking/mounting examples |
| `td_reference_audio(kind: 'line_array'\|'front_fill'\|'subwoofer'\|'delay', manufacturer?)` | TD Audio | audio deployments by subcategory |
| `td_reference_lighting(fixture?)` | TD Lighting | fixture placement & looks |
| `td_reference_venue(venue_id, room_id?, phase?: 'site_survey'…)` | TD Planner | site-survey and venue photos; previous event documentation |
| `td_link_project(event_id, app, project_id)` | all | appends to `events.related_td_project_ids` |

All return the same row shape as `search_photos`, so one thumbnail component works in every TD app.

## 3. Shared identifiers

- `equipment.id`: stable id for a confirmed make/model. TD apps can store it with their own equipment presets so reference photos follow the equipment.
- `events.id`, `venues.id`, `rooms.id`: stable ids for project associations.
- `photos.id`: never reused. Updated Lightroom edits keep the same id (new `image_revision`).

## 4. Rules for consuming apps

- Respect `confidentiality`: don't show Internal/Restricted photos in anything exported or shared without explicit user authorisation.
- Don't cache image bytes beyond the signed-URL lifetime, and never re-upload archive images elsewhere.
- Read-only. Writes (classifications, notes) go through the archive UI or future authenticated endpoints.
