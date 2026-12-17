# NSFW role inactivity

- Activity is a message, a reaction or joining a voice channel. It is saved every few minutes and on shutdown.
- Every hour the bot checks members holding the NSFW role (`ROLE_IDS.nsfw`, or the role named `gooner`) or the IRL NSFW role (`ROLE_IDS.restrictedAccess`).
- `NSFW_WARN_DAYS` (default 2) before removal the member gets a DM warning. After `NSFW_INACTIVE_DAYS` (default 14) the roles are removed, the member is DMed how to get them back, and it is posted to the mod log.
- The regular role can be picked again as usual. The IRL role has to be requested again with `/nsfw-irl request` and approved.
- Bots are ignored. Moderators with Manage Roles can exempt members with `/nsfw-activity exempt`.
- A member with no saved activity (first run, or someone who just got the role) starts counting from that check, so nobody loses a role because the bot had no history.
