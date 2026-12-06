-- Grants that do not depend on the project setting "Grant API access to new tables automatically":
-- the API roles can reach the public schema, and the service role (the secret key, used only by
-- server code such as the payment webhook) gets table and function rights. The service role
-- bypasses Row Level Security but still needs grants. Safe to run more than once.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
