#!/bin/sh
# usage: save-top.sh <id> <url>  -> frontend/public/tops/<id>.png (1024 transparent)
cd "$(dirname "$0")/../../frontend/public/tops" && curl -s -o "_$1.png" "$2" && python -c "from PIL import Image; Image.open('_$1.png').convert('RGBA').resize((1024,1024),Image.LANCZOS).save('$1.png',optimize=True)" && rm "_$1.png" && echo saved $1
