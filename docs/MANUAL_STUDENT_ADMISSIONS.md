# Manual student admissions

**Admin → Students → Create student login** uses the existing class offerings. The owner enters a name, a verified email address, selected courses within one class/stream, and a unique temporary password. This is for new student logins only. Teacher provisioning, ordinary signup, paid status and existing logins are unchanged. No password is emailed.

The Worker creates an inactive, unconfirmed Auth login with an unknown random password; assigns the roster, student profile, selected enrollments and initial unpaid status in one database transaction; then activates the owner-supplied temporary password. If a step fails, the UI reports whether login activation is incomplete and tells the owner not to share the password. An owner must inspect incomplete admissions in Supabase before retrying; the tool never resets an existing user. The student signs in with the temporary password, chooses their own, then completes normal onboarding details and policy consent. The dashboard directs unpaid students to checkout. The password-change prompt blocks navigation in the web app, not any independent Supabase client that already holds a valid token.

## Release order

1. Review and test the migration on staging against the actual roster, profiles, taxonomy, enrollments and fee schemas. Its RPC is explicitly granted to `service_role` only. It uses the existing numeric student-ID generator and does not bypass or replace normal roster or payment permissions. Do not apply the full backlog of unrelated migrations to fix this feature.
2. After the new migration is applied and verified, deploy through the normal Scholario Cloudflare Worker.
3. In Cloudflare Worker **Settings → Variables and Secrets**, keep the project URL in Wrangler configuration and add the dedicated, runtime-only `SCHOLARIO_PROVISIONING_SERVICE_KEY` for that project, and `SCHOLARIO_PROVISIONING_OWNER_IDS` as a comma-separated list of specifically authorized Supabase Auth user UUIDs. A listed UUID must also have a current `admin` profile. Add `SCHOLARIO_PROVISIONING_PASSWORD_KEY` as a separate secret: a securely generated base64-encoded 32-byte key, not an existing API key. Keep this key stable while any temporary passwords are outstanding. Do not put either secret into a build variable or the source repository.
4. Verify with a synthetic/authorized student only: create, confirm the exact course assignments and unpaid fee status, ensure the temporary password cannot be reused as the new one, change the password, complete normal onboarding, and verify the old password no longer works. Test unauthorized access and duplicate/suspended roster handling. Do not use real student credentials in logs or screenshots.

## Rollback

To disable new admissions, remove the owner-ID binding. Keep the password key and Worker rotation endpoint available until already-created students have rotated their provisional passwords. Do not delete real student accounts or enrollment data to roll back the UI.
