#!/usr/bin/env bash
# Firebase 에뮬레이터는 Java 21+ 가 필요하다.
# 지금 java 가 없거나 21 미만이면 JAVA_HOME·scoop(윈도우)·Homebrew(맥) 에서 21+ 를 찾아 쓴다.
java_major() { "$1" -version 2>&1 | sed -n 's/.*version "\([0-9][0-9]*\).*/\1/p' | head -1; }
ok() { local m; m=$(java_major "${1:-java}"); [ -n "$m" ] && [ "$m" -ge 21 ] 2>/dev/null; }

if ! ok java; then
  for d in \
    "$JAVA_HOME/bin" \
    "$HOME/scoop/apps/temurin21-jdk/current/bin" \
    /opt/homebrew/opt/openjdk@21/bin /usr/local/opt/openjdk@21/bin \
    /opt/homebrew/opt/openjdk/bin /usr/local/opt/openjdk/bin; do
    if [ -x "$d/java" ] && ok "$d/java"; then export PATH="$d:$PATH"; break; fi
  done
fi

if ! ok java; then
  echo "Java 21+ 가 필요해요. (맥: 'brew install openjdk@21', 윈도우: 'scoop install temurin21-jdk')" >&2
  exit 1
fi
exec "$@"
