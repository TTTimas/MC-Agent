#!/usr/bin/env bash
set -euo pipefail

cp -f /opt/paper/config/eula.txt /data/eula.txt
cp -f /opt/paper/config/server.properties /data/server.properties
cp -f /opt/paper/config/whitelist.json /data/whitelist.json
mkdir -p /data/cache /data/versions
cp -a /opt/paper/bootstrap/cache/. /data/cache/
cp -a /opt/paper/bootstrap/versions/. /data/versions/

world_path="/data/world"
if [[ ! -e "${world_path}/level.dat" ]]; then
  fixture_parent="${world_path}/datapacks"
  fixture_target="${fixture_parent}/mc_agent_fixed"
  fixture_staging="${fixture_parent}/.mc_agent_fixed.staging"
  fixture_previous="${fixture_parent}/.mc_agent_fixed.previous"
  scenario_parent="/data/fixed-world"
  scenario_target="${scenario_parent}/scenario.v1.json"
  scenario_staging="${scenario_parent}/.scenario.v1.json.staging"

  mkdir -p "${fixture_parent}" "${scenario_parent}"

  # Recover a swap interrupted between the two same-filesystem renames.
  if [[ -e "${fixture_previous}" && ! -e "${fixture_target}" ]]; then
    mv -- "${fixture_previous}" "${fixture_target}"
  elif [[ -e "${fixture_previous}" ]]; then
    chmod -R u+rwX "${fixture_previous}"
    rm -rf -- "${fixture_previous}"
  fi

  if [[ -e "${fixture_staging}" ]]; then
    chmod -R u+rwX "${fixture_staging}"
    rm -rf -- "${fixture_staging}"
  fi
  rm -f -- "${scenario_staging}"

  mkdir "${fixture_staging}"
  cp -R /opt/paper/fixed-world/datapacks/mc_agent_fixed/. "${fixture_staging}/"
  chmod -R u+rwX "${fixture_staging}"
  test -s "${fixture_staging}/pack.mcmeta"
  test -s "${fixture_staging}/data/minecraft/tags/function/load.json"
  test -s "${fixture_staging}/data/minecraft/tags/function/tick.json"
  test -s "${fixture_staging}/data/mc_agent/function/initialize.mcfunction"
  test -s "${fixture_staging}/data/mc_agent/function/tick.mcfunction"

  cp /opt/paper/fixed-world/scenario.v1.json "${scenario_staging}"
  chmod u+rw "${scenario_staging}"
  test -s "${scenario_staging}"

  if [[ -e "${fixture_target}" ]]; then
    mv -- "${fixture_target}" "${fixture_previous}"
  fi
  if mv -- "${fixture_staging}" "${fixture_target}"; then
    if [[ -e "${fixture_previous}" ]]; then
      chmod -R u+rwX "${fixture_previous}"
      rm -rf -- "${fixture_previous}"
    fi
  else
    fixture_status=$?
    if [[ -e "${fixture_previous}" && ! -e "${fixture_target}" ]]; then
      mv -- "${fixture_previous}" "${fixture_target}"
    fi
    exit "${fixture_status}"
  fi

  mv -f -- "${scenario_staging}" "${scenario_target}"
fi

exec java ${JAVA_OPTS:--Xms1G -Xmx2G} -jar /opt/paper/paper.jar --nogui
