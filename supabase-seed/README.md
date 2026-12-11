# Supabase seed

`unlight-data.sql.gz` is `pg_dump --data-only --inserts` of a PostgreSQL database filled by
`unlight-admin copy-db --from game_dev2.db` (rust-backend 034e98aa). Its `dump-db` md5 equals the SQLite
source (79692fdd457a30c40a69d663dd3c0d40). Used once to load the Supabase project through an Edge Function.
Contains game master data and the built-in CPU player only (no passwords).
