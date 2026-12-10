# Acceptance database of a stage. ACC_DB=sqlite (default) keeps the stage's SQLite file;
# postgres / mysql / supabase put the stage's data in database ul_acc_<N> under ACC_DB_BASE.
ACC_DB=${ACC_DB:-sqlite}; ACC_MYSQL_CLI=${ACC_MYSQL_CLI:-"-uroot -h127.0.0.1"}; ACC_ADMIN=${ACC_ADMIN:-/tmp/accept/unlight-admin}
acc_db_name() { echo "ul_acc_$(echo "$1" | sed 's/[^a-zA-Z0-9]/_/g')"; }
acc_db_url() { echo "$ACC_DB_BASE/$(acc_db_name $1)"; }
acc_db_drop() {
  local d; d=$(acc_db_name $1)
  case $ACC_DB in
    postgres|supabase) psql "${ACC_DB_ADMIN_BASE:-$ACC_DB_BASE}/${ACC_DB_ADMIN_DB:-postgres}" -qc "DROP DATABASE IF EXISTS $d WITH (FORCE)" > /dev/null 2>&1 ;;
    mysql) mysql $ACC_MYSQL_CLI -e "DROP DATABASE IF EXISTS $d" 2> /dev/null ;;
  esac
}
# acc_db_up N S: the --db arguments of the stage's Rust services (copies the stage file first).
acc_db_up() {
  local N=$1 S=$2 d; d=$(acc_db_name $N)
  [ "$ACC_DB" = sqlite ] && { echo "--db $S/data/game_dev2.db"; return; }
  acc_db_drop $N
  case $ACC_DB in
    postgres|supabase) psql "${ACC_DB_ADMIN_BASE:-$ACC_DB_BASE}/${ACC_DB_ADMIN_DB:-postgres}" -qc "CREATE DATABASE $d" > /dev/null ;;
    mysql) mysql $ACC_MYSQL_CLI -e "CREATE DATABASE $d" 2> /dev/null ;;
  esac
  $ACC_ADMIN --db "$(acc_db_url $N)" copy-db --from $S/data/game_dev2.db > /tmp/accept/$N-copydb.log 2>&1 || echo "copy-db failed for $N" >&2
  echo "--db $(acc_db_url $N) -i $S/"
}
# acc_sql FILE SQL: a statement on a stage database, wherever it lives.
acc_sql() {
  local f=$1 N
  N=$(echo "$f" | sed -n 's#^/tmp/accept/\([^/]*\)/app/server/data/game_dev2.db$#\1#p')
  if [ "$ACC_DB" = sqlite ] || [ -z "$N" ]; then sqlite3 -cmd ".timeout 10000" "$f" "$2"; else $ACC_ADMIN --db "$(acc_db_url $N)" sql "$2"; fi
}
