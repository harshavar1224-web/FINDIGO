-- Reference seed script for Supabase PostgreSQL deployments.
-- Note: In local Express/SQLite runtime, src/server/seed.ts seeds the database automatically on startup.
-- Replace profile UUIDs with real auth.users IDs after creating demo accounts in Supabase Auth.

INSERT INTO public.audit_logs (action, entity_type, entity_id, detail)
VALUES ('SUPABASE_SCHEMA_INITIALIZED', 'system', 'findigo', 'PostgreSQL + RLS migration ready for Supabase deployment.');
