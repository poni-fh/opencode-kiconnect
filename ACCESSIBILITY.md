# Accessibility

opencode-kiconnect provides KI:connect model catalog support for OpenCode, plus the
documentation in this repository. We want the docs and the plugin's output to work for
people who use keyboards, screen readers, and other assistive technology.

## Scope

- This repository's documentation, including the README and contributor guides.
- Tool results and error messages that the plugin hands to the OpenCode host application.

OpenCode owns its own model picker, prompts, and terminal rendering. Report barriers in
those interfaces to the OpenCode project.

## Priorities

- Keep Markdown headings in logical order, use real lists, and write descriptive link text.
- Do not rely on color or images alone to convey meaning.
- Keep host-facing messages plain text and explain what failed and what to do next where
  that is known.

## Known limitations

- No formal accessibility audit or conformance claim exists for this project.
- Keyboard navigation, focus order, and screen-reader announcements depend on OpenCode.
- The documentation is plain Markdown; there is no standalone web interface to test.

## Reporting an accessibility issue

Open a [bug report](https://github.com/poni-fh/opencode-kiconnect/issues/new?template=bug.yml)
and mention accessibility in the description. Include:

- what you were trying to do and what got in the way,
- the package version, plus the OpenCode version,
- your operating system, terminal, and assistive technology with version if you use one,
- steps to reproduce and a workaround if you found one.

Screenshots or recordings are optional, and you do not need to disclose a disability.
Reports are handled on a best-effort basis.
