#!/bin/sh
# Sends the visits of bots from the access log of this server to Echolot.
#
#   sudo sh echolot-logs.sh install example.com     asks before it changes anything
#   sudo sh echolot-logs.sh uninstall example.com   removes all that the first one added
#
# It needs systemd. Every minute it reads what is new in the log you choose and sends the lines in which a bot from the list
# below gives its name. A line of a person never leaves this server. The log and the web server are not changed.
# All it adds is one folder in /var/lib/echolot-logs and two files in /etc/systemd/system.

ECHOLOT='__ECHOLOT__'
BOTS='__BOTS__'

PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
umask 077
set -u

ALL=/var/lib/echolot-logs
UNITS=/etc/systemd/system
# Read at once, in bytes: far below what Echolot takes in one batch.
PART=3000000
# Parts in one run, so that a run ends; the next one goes on where it stopped.
MOST_PARTS=30
# From so many bytes at its start a log is known again after it was renamed or packed.
START=1024

say() { printf '%s\n' "$*"; }
stop() {
  say "$*" >&2
  exit 1
}
# Without an answer it is a no.
ask() {
  printf '%s ' "$1"
  IFS= read -r answer || answer=
}
agreed() {
  ask "$1 [y/N]"
  case $answer in [yY] | [yY][eE][sS]) return 0 ;; *) return 1 ;; esac
}
# Names of files with other signs are left alone.
is_plain() { case $1 in *[!A-Za-z0-9._/@+:,=-]*) return 1 ;; *) return 0 ;; esac; }
size_of() { wc -c <"$1" | tr -d ' '; }

# --- Which lines are sent ---

# Gives the lines of bots on the websites in SITES. The name counts only where the browser gives its own: a person may open an
# address that holds the name of a bot. A line that names no website counts only with NAMELESS=1. Unknown lines are dropped.
# "look": counts lines instead, as: read, known, with the name of the browser, without a website, of these websites, of any.
bots_of() {
  awk -v named="$BOTS" -v sites="$SITES" -v nameless="$NAMELESS" -v look="${1:-}" '
    function bare(host) { host = tolower(host); sub(/:[0-9]+$/, "", host); sub(/\.$/, "", host); sub(/^www\./, "", host); return host }
    # Up to the quote that ends it.
    function text(rest) { return match(rest, /^([^"\\]|\\.)*"/) ? substr(rest, 1, RLENGTH - 1) : "" }
    # Inside a value JSON writes a quote as \", so a name with plain quotes is a real one.
    function json(name, at) { at = index($0, name); return at ? text(substr($0, at + length(name))) : "" }
    function is_ip(one) { return one ~ /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ || one ~ /^[0-9a-fA-F.]*:[0-9a-fA-F.]*:[0-9a-fA-F:.]*$/ }
    BEGIN { count = split(sites, list, " "); for (i = 1; i <= count; i++) mine[bare(list[i])] = 1 }
    { lines++; host = agent = "" }
    length($0) > 16384 { next }
    /^\{/ {
      # Only with a time that Echolot reads, else the lines would be noted as sent and thrown away there.
      if (index($0, "\"RequestPath\":\"")) {
        if (!match($0, /"(StartUTC|time)":"[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T/)) next
        host = json("\"RequestHost\":\""); agent = json("\"request_User-Agent\":\"")
      }
      else if (index($0, "\"request\":{") && index($0, "\"uri\":\"")) {
        if (!match($0, /"ts":([0-9]|"[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[^"]*(Z|[+-][0-9][0-9]:?[0-9][0-9])")/)) next
        host = json("\"host\":\""); agent = json("\"User-Agent\":[\"")
      }
      else next
    }
    /^[^{]/ {
      if (!match($0, /^[^"]*\[[0-3][0-9]\/[A-Z][a-z][a-z]\/[0-9][0-9][0-9][0-9]:[0-9][0-9]:[0-9][0-9]:[0-9][0-9] [+-][0-9][0-9][0-9][0-9]\] "([^"\\]|\\.)*" ([0-9][0-9][0-9]|-) ([0-9]+|-)/)) next
      rest = substr($0, RLENGTH + 1)
      if (match(rest, /^ "([^"\\]|\\.)*" "/)) agent = text(substr(rest, RLENGTH + 1))
      split($0, word, " ")
      # Two addresses in front: somebody asked for the server by its address, which is not one of these websites.
      if (is_ip(word[2])) host = word[1]
    }
    /^$/ { next }
    {
      known++
      if (host != "" && host != "-") hosted++
      if (agent == "" || agent == "-") next
      agents++
      if (host == "" || host == "-") { without++; if (!nameless) next }
      else if (!(bare(host) in mine)) next
      else own++
      if (!look && agent ~ named) print
    }
    END { if (look) print lines + 0, known + 0, agents + 0, without + 0, own + 0, hosted + 0 }'
}

# Tries the filter on lines with a known answer before it is trusted with real ones.
filter_works() (
  SITES=example.com NAMELESS=1
  time='[20/Dec/2026:10:00:00 +0000]' bot='Mozilla/5.0 (compatible; GPTBot/1.4; +https://openai.com/gptbot)'
  good="192.0.2.1 - - $time \"GET / HTTP/1.1\" 200 5 \"-\" \"$bot\""
  bad="192.0.2.1 - - $time \"GET /?q=GPTBot/1.4 HTTP/1.1\" 200 5 \"https://example.com/GPTBot/1.4\" \"Mozilla/5.0 Firefox/140.0\"
{\"request\":{\"host\":\"example.com\",\"uri\":\"/\\\"User-Agent\\\":[\\\"GPTBot/1.4\",\"headers\":{\"User-Agent\":[\"Firefox/140.0\"]}}}
www.example.org:443 $good"
  [ "$(printf '%s\n%s\n' "$bad" "$good" | bots_of)" = "$good" ]
)

# --- Where the log was read last ---

# The folder in which a file really lies. A log folder may belong to another user than root, who could put a link there to a
# file that only root may read: nothing outside the folder of the log is read.
dir_of() { at_path=$(readlink -f -- "$1") && say "${at_path%/*}"; }
inside() { [ "$(dir_of "$1")" = "$LOGDIR" ]; }

# The older parts of the log, the oldest first: access.log.1, access.log.2.gz, access.log-20261220, access-2026-12-20.log.
older() {
  case $LOG in *.log) other="${LOG%.log}-" ;; *) other="$LOG.none-" ;; esac
  # Only dates after the dash: shop-2.log beside shop.log is the log of another website.
  ls -tr -- "$LOG".[0-9]* "$LOG"-[0-9]* "$other"20[0-9][0-9]* 2>/dev/null | while IFS= read -r one; do
    # Only plain and gzip parts can be read.
    case $one in *.xz | *.bz2 | *.zst | *.zip) continue ;; esac
    inside "$one" || continue
    # While one is being packed, both are there.
    if is_plain "$one" && [ -f "$one" ] && { [ "$one" = "${one%.gz}" ] || [ ! -e "${one%.gz}" ]; }; then say "$one"; fi
  done
}
# A file from the byte after $2.
from() { case $1 in *.gz) gzip -dc -- "$1" 2>/dev/null | tail -c "+$(($2 + 1))" ;; *) tail -c "+$(($2 + 1))" -- "$1" ;; esac; }
mark_of() { from "$1" 0 2>/dev/null | head -c "$2" | cksum; }
# Is it the file that was read last? Its start says so, whatever its name is now.
is_same() {
  # The mark of an empty file fits every file.
  [ "$LENGTH" -gt 0 ] || [ "$1" = "$LOG" ] || return 1
  case $1 in *.gz) ;; *) [ "$(size_of "$1")" -ge "$OFFSET" ] || return 1 ;; esac
  [ "$(mark_of "$1" "$LENGTH")" = "$MARK" ]
}
# note FOLDER OFFSET LENGTH MARK: the place up to which a file was read, and the mark of its start.
note() {
  OFFSET=$2 LENGTH=$3 MARK=$4
  say "$OFFSET $LENGTH $MARK" >"$1/place.new" && mv -f "$1/place.new" "$1/place" || stop "The place in the log could not be noted."
}
# keep FOLDER FILE OFFSET LENGTH
keep() {
  length=$4
  [ "$length" -le "$START" ] || length=$START
  note "$1" "$3" "$length" "$(mark_of "$2" "$length")"
}

# --- Sending ---

# post FOLDER FILE [more for curl]: sets CODE. The token stands in a file that curl reads, never in the command.
post() {
  at=$1 body=$2
  shift 2
  CODE=$(curl -q -sS -K "$at/token" -o /dev/null -w '%{http_code}' --connect-timeout 10 --max-time 120 -H 'Content-Type: text/plain' -H 'Expect:' "$@" --data-binary "@$body")
  [ "$CODE" = 204 ]
}

send_part() {
  size=$(size_of "$work/part")
  whole=$size
  # The last line may still be on its way.
  if [ "$size" -gt 0 ] && [ "$(tail -c 1 "$work/part" | wc -l)" -eq 0 ]; then whole=$((size - $(tail -n 1 "$work/part" | wc -c))); fi
  # One line longer than a part is no visit.
  if [ "$whole" -eq 0 ] && [ "$size" -eq "$PART" ]; then whole=$size; fi
  [ "$whole" -gt 0 ] || return 1
  # The place to note is taken now: the log may be rotated while the lines are on their way.
  end=$((OFFSET + whole))
  length=$end
  [ "$length" -le "$START" ] || length=$START
  if [ "$OFFSET" = 0 ]; then
    mark=$(head -c "$length" "$work/part" | cksum)
  else
    mark=$(mark_of "$FILE" "$length")
    # It was rotated while this part was read: the next run finds it under its new name.
    is_same "$FILE" || return 1
  fi
  # A crash of the server can leave zero bytes in a log.
  head -c "$whole" "$work/part" | tr -d '\000' | bots_of >"$work/bots" || stop "The filter failed. Nothing was sent."
  if [ -s "$work/bots" ]; then
    gzip -c "$work/bots" >"$work/bots.gz" || stop "The lines could not be packed. Nothing was sent."
    if ! post "$FOLDER" "$work/bots.gz"; then
      # 400: no line could be read, and sending them again would not help.
      if [ "$CODE" = 400 ]; then say "Echolot could not read these lines. They are left out." >&2; else return 1; fi
    fi
  fi
  note "$FOLDER" "$end" "$length" "$mark"
}

send() {
  # shellcheck source=/dev/null
  . "$FOLDER/settings" || stop "Nothing is installed for $SITE."
  # After a refused token it asks once an hour, not every minute.
  [ -z "$(find "$FOLDER/refused" -mmin -60 2>/dev/null)" ] || exit 0
  filter_works || stop "The filter does not work on this server. Nothing was sent."
  work=$FOLDER/work
  rm -rf "$work"
  mkdir "$work" || exit 1
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' INT TERM HUP
  read -r OFFSET LENGTH MARK <"$FOLDER/place" || stop "The place in the log is lost. Install it again."
  CODE=204 FILE=$LOG backlog=0 parts=$MOST_PARTS queue=
  [ ! -e "$LOG" ] || inside "$LOG" || stop "$LOG now leads to another folder than $LOGDIR. Nothing was sent. Install it again if that is meant."
  if [ -f "$LOG" ] && is_same "$LOG"; then
    queue=$LOG
  else
    for one in $(older); do
      if [ -n "$queue" ] || is_same "$one"; then queue="$queue $one"; fi
    done
    if [ -z "$queue" ]; then
      OFFSET=0
      [ ! -f "$LOG" ] || say "This is another log than before and the older part is gone. It is read from its start." >&2
    fi
    [ ! -f "$LOG" ] || queue="$queue $LOG"
  fi
  first=1
  for FILE in $queue; do
    [ -n "$first" ] || OFFSET=0
    first=
    while [ "$parts" -gt 0 ]; do
      parts=$((parts - 1))
      # shortcut: a packed file is unpacked from its start for every part, slow from about 2 GB; unpack it once then
      from "$FILE" "$OFFSET" | head -c "$PART" >"$work/part"
      send_part || break
    done
    if [ "$CODE" != 204 ] && [ "$CODE" != 400 ]; then break; fi
    [ "$parts" -gt 0 ] || break
    # The web server may write to the renamed log for a moment.
    [ "$FILE" = "$LOG" ] || [ -n "$(find "$FILE" -mmin +1)" ] || break
  done
  sent=$CODE
  if [ "$sent" != 401 ]; then
    is_left=
    for one in $queue; do
      # A place in a packed file counts unpacked bytes, so its size does too.
      case $one in *.gz) left=$(from "$one" 0 | wc -c | tr -d ' ') ;; *) left=$(size_of "$one") ;; esac
      if [ "$one" = "$FILE" ]; then is_left=1 left=$((left - OFFSET)); fi
      if [ -n "$is_left" ] && [ "$left" -gt 0 ]; then backlog=$((backlog + left)); fi
    done
    if [ -f "$LOG" ]; then age=$(($(date +%s) - $(date -r "$LOG" +%s))); else age=unknown; fi
    # Written in the same second.
    case $age in -*) age=0 ;; esac
    # The sign of life: also when no bot came. It says how the log is, so that silence can be told from a broken log.
    post "$FOLDER" /dev/null -H "X-Log-Age: $age" -H "X-Log-Backlog: $backlog" || [ "$sent" != 204 ] || sent=$CODE
  fi
  case $sent in
    204 | 400) rm -f "$FOLDER/refused" ;;
    401)
      : >"$FOLDER/refused"
      stop "Echolot does not know this token any more. Make a new one on the page of the website and install again."
      ;;
    413) stop "Something in front of Echolot refuses requests of this size (413). Nothing is lost; it is tried again." ;;
    *) say "Echolot did not take it now (answer $sent). It is tried again in a minute." >&2 ;;
  esac
}

# --- Installing ---

service() {
  cat <<END
[Unit]
Description=Sends the visits of bots on $SITE to Echolot
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=/bin/sh $FOLDER/echolot-logs.sh send $SITE
TimeoutStartSec=15min
Nice=10
MemoryMax=256M
TasksMax=32
NoNewPrivileges=yes
CapabilityBoundingSet=CAP_DAC_READ_SEARCH
ProtectSystem=strict
ReadWritePaths=$FOLDER
ProtectHome=read-only
PrivateTmp=yes
PrivateDevices=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
END
}
timer() {
  cat <<END
[Unit]
Description=Sends the visits of bots on $SITE to Echolot every minute

[Timer]
OnActiveSec=1min
OnUnitInactiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
END
}

how_to_log() {
  cat <<'END'

No log was chosen and nothing was changed. This script never switches a log on. How to do it yourself:

  nginx     access_log /var/log/nginx/access.log combined;      then: nginx -t && systemctl reload nginx
  Apache    CustomLog /var/log/apache2/access.log combined      then: apachectl configtest && systemctl reload apache2
  Caddy     in the block of the website: log { output file /var/log/caddy/access.log }
  Traefik   --accesslog=true --accesslog.format=json --accesslog.filepath=/traefik/access.log
  (Coolify) --accesslog.fields.headers.names.User-Agent=keep
            /traefik has to be a folder of this server, in Coolify it is /data/coolify/proxy.

In a container the log has to be a file in a folder that is mounted from this server. If that cannot be done, let the app of the
website report bots by itself: the code is on the same page as the token.
Several websites in one log: put $host (nginx) or %v (Apache, vhost_combined) at the start of each line.
Then run this script again.
END
  exit 1
}

choose_log() {
  found=$({
    grep -rhs '^[[:space:]]*access_log[[:space:]]' /etc/nginx/ | sed -n 's/^[[:space:]]*access_log[[:space:]]*\(\/[^ ;]*\).*/\1/p'
    ls -- /var/log/nginx/*access*.log /var/log/apache2/*access*.log /var/log/httpd/*access*log /var/log/caddy/*.log /var/log/traefik/*.log /data/coolify/proxy/*.log 2>/dev/null
  } | sort -u | while IFS= read -r one; do if is_plain "$one" && [ -f "$one" ]; then say "$one"; fi; done)
  if [ -n "$found" ]; then
    say "Access logs on this server:"
    say "$found" | awk '{ print "  " NR "  " $0 }'
    ask "Which one holds the visits of $SITE? Its number, or the path of another file:"
  else
    say "No access log was found in the usual places."
    ask "The path of the log, or Enter to see how to switch one on:"
  fi
  case $answer in
    '') how_to_log ;;
    *[!0-9]*) LOG=$answer ;;
    *) LOG=$(say "$found" | sed -n "${answer}p") ;;
  esac
  case $LOG in /*) ;; *) stop "This is no path of a file. Nothing was changed." ;; esac
  is_plain "$LOG" || stop "The path holds a space or another sign that this script does not take. Nothing was changed."
  case $LOG in *.gz) stop "Choose the log that is written now, not an older part of it. Nothing was changed." ;; esac
  [ -f "$LOG" ] || stop "There is no file $LOG. Nothing was changed."
}

check_log() {
  NAMELESS=1
  newest=$(older | tail -n 1)
  # shellcheck disable=SC2046
  set -- $({ [ -z "$newest" ] || from "$newest" 0 | tail -c 1000000; tail -c 1000000 "$LOG"; } | tr -d '\000' | bots_of look)
  [ $# = 6 ] || stop "The log could not be read. Nothing was changed."
  [ "$1" -gt 0 ] || stop "The log is empty. Open the website once, then run this script again. Nothing was changed."
  [ "$2" -gt 0 ] || stop "The format of this log is not known. Echolot reads combined (nginx, Apache) and the JSON of Caddy and Traefik. Nothing was changed."
  if [ "$3" = 0 ]; then
    say "This log does not hold the name of the browser (User-Agent), so no bot can be seen in it."
    how_to_log
  fi
  if [ "$6" = 0 ]; then
    say "Lines of this log do not say which website they are of."
    agreed "Does it hold visits of $SITES only?" || how_to_log
  else
    # A log that names websites: a line without a name is of none that is known.
    NAMELESS=
    [ "$4" = 0 ] || say "Some lines of this log do not say which website they are of. They are not sent."
    [ "$5" -gt 0 ] || agreed "The newest lines of this log are all of other websites, none of $SITES. Use it anyway?" || stop "Nothing was changed."
  fi
}

ask_token() {
  # Not in the environment, also when somebody put a variable of this name there.
  unset token
  printf 'The token from Echolot (it stays hidden while you paste it): '
  if [ -t 0 ]; then
    trap 'stty echo; exit 1' INT TERM HUP
    stty -echo
  fi
  IFS= read -r token || token=
  if [ -t 0 ]; then
    stty echo
    trap 'exit 1' INT TERM HUP
  fi
  say
  case $token in *[!A-Za-z0-9_-]*) token= ;; esac
  [ ${#token} = 43 ] || stop "This is no token of Echolot. Nothing was changed."
}

# Runs at every end of the installation; `changing` is set as long as it is not finished.
undo() {
  [ -n "$changing" ] || return 0
  changing=
  trap '' INT TERM HUP
  say "The installation did not finish. Everything is put back as it was." >&2
  rm -rf "$new"
  if [ "$had" = 0 ] || [ -d "$old" ]; then
    systemctl disable --now "$UNIT.timer" 2>/dev/null
    systemctl stop "$UNIT.service" 2>/dev/null
    rm -rf "$FOLDER"
    rm -f "$UNITS/$UNIT.service" "$UNITS/$UNIT.timer"
  fi
  if [ -d "$old" ]; then
    mv "$old" "$FOLDER"
    cp "$FOLDER/$UNIT.service" "$FOLDER/$UNIT.timer" "$UNITS/"
  fi
  systemctl daemon-reload
  [ "$had" = 0 ] || systemctl enable --now "$UNIT.timer"
  rmdir "$ALL" 2>/dev/null
}

install() {
  [ -f "$0" ] || stop "Save this script as a file and read it first, then run the file."
  [ -d /run/systemd/system ] || stop "This server does not run systemd, which this script needs. Nothing was changed."
  for tool in awk cksum curl find gzip readlink systemctl; do command -v "$tool" >/dev/null || stop "The program $tool is missing. Nothing was changed."; done
  filter_works || stop "The filter does not work on this server. Nothing was changed."
  choose_log
  LOGDIR=$(dir_of "$LOG") && is_plain "$LOGDIR" || stop "The folder of this log could not be told. Nothing was changed."
  check_log
  old=$ALL/.old-$SITE had=0 place=
  # Left by an installation that was killed.
  if [ -d "$old" ]; then if [ -d "$FOLDER" ]; then rm -rf "$old"; else mv "$old" "$FOLDER"; fi; fi
  if [ -d "$FOLDER" ]; then
    had=1
    # A place that cannot be read is not kept: installing again is how it is repaired.
    mark=
    if grep -qxF "LOG='$LOG'" "$FOLDER/settings" && read -r offset length mark 2>/dev/null <"$FOLDER/place" && [ -n "$mark" ]; then place=kept; fi
  fi
  first=$LOG
  if [ -z "$place" ] && [ -n "$(older)" ] && agreed "There are $(older | wc -l | tr -d ' ') older parts of this log. Send the visits of bots from them too, once?
Say no if the app of the website already reported visits of that time: they would count twice."; then
    # The oldest that holds anything.
    oldest=$(older | while IFS= read -r one; do
      if [ "$(from "$one" 0 | head -c 1 | wc -c)" -gt 0 ]; then
        say "$one"
        break
      fi
    done)
    [ -z "$oldest" ] || first=$oldest place=oldest
  fi

  cat <<END

This will be done:

  Every minute as root: read what is new in $LOG
  and send the lines of bots on $SITES to $ECHOLOT
  The log and the web server are not changed.

  New folder  $FOLDER
              this script, the token (only root can read it) and the place up to which the log was read
  New file    $UNITS/$UNIT.service

$(service | sed 's/^./      &/')

  New file    $UNITS/$UNIT.timer

$(timer | sed 's/^./      &/')

To remove all of it:  sudo sh $FOLDER/echolot-logs.sh uninstall $SITE

END
  agreed "Go on?" || stop "Nothing was changed."
  ask_token

  # A fixed name, so that what an installation that was killed left, the token too, is removed by the next one or by uninstall.
  new=$ALL/.new-$SITE
  mkdir -p "$ALL" && rm -rf "$new" && mkdir "$new" || stop "The folder $ALL could not be made."
  changing=1
  trap undo EXIT
  trap 'exit 1' INT TERM HUP
  {
    printf 'url = "%s"\nheader = "Authorization: Bearer %s"\n' "$ECHOLOT" "$token" >"$new/token" &&
      printf "LOG='%s'\nLOGDIR='%s'\nSITES='%s'\nNAMELESS='%s'\n" "$LOG" "$LOGDIR" "$SITES" "$NAMELESS" >"$new/settings" &&
      cp -- "$0" "$new/echolot-logs.sh" && service >"$new/$UNIT.service" && timer >"$new/$UNIT.timer" &&
      chmod 644 "$new/$UNIT.service" "$new/$UNIT.timer"
  } || stop "The files could not be written."
  unset token
  post "$new" /dev/null || case $CODE in
    401) stop "Echolot does not know this token. It is shown once and ends when a new one is made." ;;
    *) stop "Echolot does not answer as it should at $ECHOLOT (answer $CODE)." ;;
  esac

  if [ "$had" = 1 ]; then
    systemctl disable --now "$UNIT.timer"
    systemctl stop "$UNIT.service"
  fi
  case $place in
    kept) cp "$FOLDER/place" "$new/place" || stop "The place in the log could not be kept." ;;
    oldest) keep "$new" "$first" 0 "$(size_of "$first")" ;;
    *) keep "$new" "$LOG" "$(size_of "$LOG")" "$(size_of "$LOG")" ;;
  esac
  [ "$had" = 0 ] || mv "$FOLDER" "$old" || stop "The folder could not be replaced."
  mv "$new" "$FOLDER" && cp "$FOLDER/$UNIT.service" "$FOLDER/$UNIT.timer" "$UNITS/" && chmod 644 "$UNITS/$UNIT.service" "$UNITS/$UNIT.timer" || stop "The files could not be put in their place."
  [ "$place" != oldest ] || say "The older parts are being sent. It may take some minutes."
  systemctl daemon-reload && systemctl start "$UNIT.service" && systemctl enable --now "$UNIT.timer" || stop "The service did not start. See: journalctl -u $UNIT.service"
  changing=
  rm -rf "$old"
  say
  say "It works: Echolot has the first signal, and new visits of bots go there every minute."
  say "What it says:   journalctl -u $UNIT.service"
  say "To remove it:   sudo sh $FOLDER/echolot-logs.sh uninstall $SITE"
}

uninstall() {
  if [ ! -d "$FOLDER" ] && [ ! -d "$ALL/.new-$SITE" ] && [ ! -e "$UNITS/$UNIT.service" ] && [ ! -e "$UNITS/$UNIT.timer" ]; then stop "Nothing is installed for $SITE."; fi
  say "This will be removed: $FOLDER, $UNITS/$UNIT.service and $UNITS/$UNIT.timer."
  agreed "Go on?" || stop "Nothing was changed."
  systemctl disable --now "$UNIT.timer"
  systemctl stop "$UNIT.service"
  rm -rf "$FOLDER" "$ALL/.old-$SITE" "$ALL/.new-$SITE" && rm -f "$UNITS/$UNIT.service" "$UNITS/$UNIT.timer" || stop "Not everything could be removed."
  systemctl daemon-reload
  systemctl reset-failed "$UNIT.service" 2>/dev/null
  rmdir "$ALL" 2>/dev/null
  say "Removed. What Echolot already has stays there. Withdraw the token on the page of the website too."
}

main() {
  action=${1:-}
  [ $# -gt 1 ] || action=
  case $action in install | uninstall | send) ;; *) stop "Use: sudo sh echolot-logs.sh install example.com   or: uninstall example.com" ;; esac
  shift
  for one in "$@"; do case $one in *[!a-z0-9._-]* | [.-]* | *..* | '') stop "This is no name of a website: $one" ;; esac; done
  SITE=$1 SITES="$*" NAMELESS='' changing=''
  FOLDER=$ALL/$SITE UNIT=echolot-logs-$SITE
  [ "$(id -u)" = 0 ] || stop "It has to run as root: put sudo in front."
  "$action"
}

# On the last line, so that a script which was cut off on its way does nothing.
main "$@"; exit
