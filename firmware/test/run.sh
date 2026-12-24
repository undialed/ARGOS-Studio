#!/bin/sh
set -eu
cd "$(dirname "$0")"
dir=$(mktemp -d "$PWD/.run.XXXXXX")
trap 'rm -rf "$dir"' EXIT
export TMPDIR="$dir/" CLANG_MODULE_CACHE_PATH="$dir/modules" TSX_DISABLE_CACHE=1
../../node_modules/.bin/tsx cases.ts > "$dir/cases"
for suite in logic controller regression fixtures; do
  clang++ -std=c++17 -Wall -Wextra -Werror -pedantic -fsanitize=address,undefined -I../argos_leg -I. "$suite.cpp" -o "$dir/$suite"
  if [ "$suite" = fixtures ]; then
    for file in ../fixtures/*.txt; do
      "$dir/$suite" "$(basename "$file" .txt)" > "$dir/replay"
      diff -u "$file" "$dir/replay"
      echo "Replayed $file"
    done
  elif [ "$suite" = regression ]; then
    sh regress.sh "$dir/$suite"
    echo 'Review regressions passed'
  else
    "$dir/$suite" < "$dir/cases"
  fi
done
# Whole-robot balance: the same leg model, then the real code against the simulated robot.
cmp ../argos_leg/leg_model.h ../argos_robot/leg_model.h
clang++ -std=c++17 -Wall -Wextra -Werror -fsanitize=address,undefined -I../argos_robot -Ifake imu_test.cpp -o "$dir/imu"
"$dir/imu"
clang++ -std=c++17 -O1 -Wall -Wextra -Werror -fsanitize=address,undefined -I../argos_robot balance_host.cpp -o "$dir/balance"
../../node_modules/.bin/tsx balance.ts "$dir/balance" "$dir"
