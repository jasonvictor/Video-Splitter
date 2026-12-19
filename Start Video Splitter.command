#!/bin/zsh
cd "$(dirname "$0")"

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed. Install it via Homebrew: brew install node"
  read -k 1 "?Press any key to close..."
  exit 1
fi

PORT="${PORT:-3847}"
URL="http://127.0.0.1:${PORT}"

# Open browser automatically once the server starts
(sleep 0.8 && open "$URL") &

echo "Starting Video Splitter at ${URL}..."
echo "Press Ctrl+C to stop the server."
exec node server.js
