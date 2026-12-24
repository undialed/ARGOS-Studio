#!/bin/sh
set -eu
failed=0
for c in  usb fair partial interrupt support L B shortHip \
    shortKnee diagnostic excursion backoff zero x watchdog earlyIdle \
    rest H K h k unknown baseline rollback \
    outage reboot uncertain session hello staged latch coverage \
    overflow cancelStep overrun dbc order hbRollback slowRollback supportLost \
    lateSample expiredDiagnostic stepReplay watchCancel cancelAuto baselineCancel freshQuery watchGap \
    bootIdle rehome reactivation overrunStale currentLatch oldest travelMax lostIdle straight; do
  if ! "$1" "$c"; then echo "FAIL $c"; failed=1; fi
done
exit "$failed"
