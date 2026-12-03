-- Service-key writes (recruitment plan T8, docs/ARCHITECTURE.md → Public website): an audit entry
-- can be made by one of our own servers calling with its key — the careers website — instead of a
-- person. Its actor is kind `service`, named in actor_name (`website`), with no actor_id, IP or device.
--
-- Adding a column with a constant default rewrites no row and fires no row trigger, so the
-- append-only triggers (no UPDATE / DELETE / TRUNCATE) stay as they are: every existing entry reads
-- `user` (a person, or the system when actor_id is null), which is what each of them is.
ALTER TABLE "audit_entries" ADD COLUMN "actor_kind" TEXT NOT NULL DEFAULT 'user';

ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_actor_kind_check"
    CHECK ("actor_kind" IN ('user', 'service'));

-- A service is never a user account, and always says which service it is.
ALTER TABLE "audit_entries" ADD CONSTRAINT "audit_entries_service_actor_check"
    CHECK ("actor_kind" <> 'service' OR ("actor_id" IS NULL AND "actor_name" IS NOT NULL));
