# pi-fork-out

A [Pi](https://pi.dev) extension that opens a fork of the current conversation in a new terminal pane, tab, or window.
The original session stays open.

## Supported terminals and multiplexers

- [Herdr TUI](https://herdr.dev/tui) (Windows, macOS, Linux)
- [Rex](https://www.superlogical.com/rex) (Windows, macOS, Linux)
- [Ghostty](https://ghostty.org) (macOS)
- Windows Terminal (Windows)

## Install

```shell
pi install git:github.com/vadimtrifonov/pi-fork-out
```

## Usage

```text
/clone-out [right|down|tab|window]  # Copy the active branch at the current position (default: right)
/fork-out  [right|down|tab|window]  # Create a new branch from an earlier point (default: right)
```

`window` opens Ghostty on macOS or Windows Terminal on Windows.

In `/fork-out`, selecting a user message forks before it and restores its text as an editable draft.

## Limits

- If you use `--api-key`, forks and clones fall back to Pi’s default credentials.
- In Ghostty and Rex, new Pi sessions don’t inherit environment variables set only in the current shell.
- On Windows, Herdr panes must run PowerShell; `cmd.exe` is not supported.

## License

MIT
