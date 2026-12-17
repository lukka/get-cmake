#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: CMAKE_DIR=<dir> NINJA_DIR=<dir> $0 <cmake-requested-ver> <ninja-requested-ver>"
  exit 1
fi

: "${CMAKE_DIR:?CMAKE_DIR must be set}"
: "${NINJA_DIR:?NINJA_DIR must be set}"

CMAKE_REQUESTED_VER="$1"
NINJA_REQUESTED_VER="$2"

if command -v cygpath >/dev/null 2>&1; then
  CMAKE_DIR="$(cygpath -u "${CMAKE_DIR}")"
  NINJA_DIR="$(cygpath -u "${NINJA_DIR}")"
fi

CMAKE_DIR="${CMAKE_DIR%/}"
NINJA_DIR="${NINJA_DIR%/}"

command -v cmake
command -v ninja

CMAKE_BIN="${CMAKE_DIR}/cmake"
NINJA_BIN="${NINJA_DIR}/ninja"

"${CMAKE_BIN}" --version
"${NINJA_BIN}" --version

CMAKE_VER="$("${CMAKE_BIN}" --version)"
NINJA_VER="$("${NINJA_BIN}" --version)"
PATH_CMAKE_VER="$(cmake --version)"
PATH_NINJA_VER="$(ninja --version)"

if [[ "${PATH_CMAKE_VER}" != "${CMAKE_VER}" ]]; then
  echo "ASSERTION FAILED! PATH-resolved cmake ('${PATH_CMAKE_VER}') does not match installed '${CMAKE_BIN}' ('${CMAKE_VER}')."
  exit 1
fi

if [[ "${PATH_NINJA_VER}" != "${NINJA_VER}" ]]; then
  echo "ASSERTION FAILED! PATH-resolved ninja ('${PATH_NINJA_VER}') does not match installed '${NINJA_BIN}' ('${NINJA_VER}')."
  exit 1
fi

case "${CMAKE_REQUESTED_VER}" in
  ''|'latest')
    EXPECTED_CMAKE_VER="$(tr -d '\r' < .latest_cmake_version)"
    ;;
  'latestrc')
    EXPECTED_CMAKE_VER="$(tr -d '\r' < .latestrc_cmake_version)"
    ;;
  'nightly')
    EXPECTED_CMAKE_VER='[0-9]+\.[0-9]+\.[0-9]{8}-g[0-9a-f]+'
    ;;
  \~*)
    VER="${CMAKE_REQUESTED_VER:1}"
    EXPECTED_CMAKE_VER="${VER%.*}"
    ;;
  \^*)
    VER="${CMAKE_REQUESTED_VER:1}"
    EXPECTED_CMAKE_VER="${VER%.*.*}"
    ;;
  *)
    EXPECTED_CMAKE_VER="${CMAKE_REQUESTED_VER}"
    ;;
esac

if ! [[ "${CMAKE_VER}" =~ cmake\ version\ ${EXPECTED_CMAKE_VER} ]]; then
  echo "ASSERTION FAILED! Instead of '${EXPECTED_CMAKE_VER}', found:"
  echo "${CMAKE_VER}"
  exit 1
fi

case "${NINJA_REQUESTED_VER}" in
  ''|'latest')
    EXPECTED_NINJA_VER="$(tr -d '\r' < .latest_ninja_version)"
    ;;
  \~*)
    VER="${NINJA_REQUESTED_VER:1}"
    EXPECTED_NINJA_VER="${VER%.*}"
    ;;
  \^*)
    VER="${NINJA_REQUESTED_VER:1}"
    EXPECTED_NINJA_VER="${VER%.*.*}"
    ;;
  *)
    EXPECTED_NINJA_VER="${NINJA_REQUESTED_VER}"
    ;;
esac

if ! [[ "${NINJA_VER}" =~ ^${EXPECTED_NINJA_VER} ]]; then
  echo "ASSERTION FAILED! Instead of '${EXPECTED_NINJA_VER}', found:"
  echo "${NINJA_VER}"
  exit 1
fi
