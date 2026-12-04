#!/usr/bin/env bash
# ==============================================================================
# APEX DIGITAL TV - PHASE 3.3.10
# 24-HOUR DEDICATED PERSISTENT RUNNER EXECUTION SCRIPT
# Target: Channel 999 — Apex Staging Pilot HD (127.0.0.1:8089)
# Production: Channel 101 — Port 3000 UNTOUCHED
# ==============================================================================

set -euo pipefail

LOG_DIR="/tmp/apex_staging_pilot/endurance_logs"
HLS_DIR="/tmp/apex_staging_pilot/hls/live"
RUN_LOG="$LOG_DIR/endurance_run.log"
PID_FILE="$LOG_DIR/endurance.pid"
DURATION_SEC=86400 # 24 Continuous Hours (43,200 segments)
SAMPLE_SEC=60

mkdir -p "$LOG_DIR"
mkdir -p "$HLS_DIR"

echo "================================================================================"
echo "APEX DIGITAL TV — CHANNEL 999 24-HOUR ENDURANCE RUNNER"
echo "Target Duration: $DURATION_SEC seconds (24.00 continuous hours)"
echo "Target Channel: 999 (Apex Staging Pilot HD)"
echo "Binding: 127.0.0.1:8089 (Localhost Only)"
echo "HLS Storage: $HLS_DIR"
echo "Log Directory: $LOG_DIR"
echo "Production Port 3000 Status: STRICTLY UNTOUCHED"
echo "================================================================================"

# 1. Host Environment Sanity Checks
echo "[Pre-Flight] Checking Linux host environment..."
echo "[Pre-Flight] Kernel: $(uname -a)"
echo "[Pre-Flight] Node.js: $(node -v)"
echo "[Pre-Flight] FFmpeg: $(ffmpeg -version | head -n 1)"

# Check available memory (>= 2GB recommended)
AVAIL_MEM_KB=$(grep MemAvailable /proc/meminfo | awk '{print $2}')
if [ "$AVAIL_MEM_KB" -lt 1500000 ]; then
  echo "[WARNING] Available memory ($((AVAIL_MEM_KB / 1024)) MB) is below recommended 1.5 GB."
fi

# Check available disk space on /tmp (>= 3GB recommended)
AVAIL_DISK_MB=$(df -m /tmp | tail -n 1 | awk '{print $4}')
echo "[Pre-Flight] Available disk on /tmp: ${AVAIL_DISK_MB} MB"

# 2. Launch Dedicated Endurance Harness in Background
echo "[Execution] Launching 24-hour endurance harness..."
nohup npx tsx src/staging/endurance/runEnduranceTest.ts \
  --duration-sec "$DURATION_SEC" \
  --metric-interval-sec "$SAMPLE_SEC" \
  > "$RUN_LOG" 2>&1 &

HARNESS_PID=$!
echo "$HARNESS_PID" > "$PID_FILE"

echo "[Execution] Endurance harness started with PID: $HARNESS_PID"
echo "[Execution] Live output streaming to: $RUN_LOG"
echo "[Execution] Metrics recording to: $LOG_DIR/metrics.csv"
echo ""
echo "To monitor live metrics in real-time:"
echo "  tail -f $RUN_LOG"
echo "  watch -n 10 'tail -n 10 $LOG_DIR/metrics.csv'"
echo ""
echo "To check process status:"
echo "  kill -0 $HARNESS_PID && echo 'Endurance process is ACTIVE' || echo 'Process STOPPED'"
echo ""
echo "To terminate gracefully and write final report early:"
echo "  kill -SIGINT $HARNESS_PID"
echo "================================================================================"
