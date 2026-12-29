//! Markdown to drawable blocks, for the hover peek.
//!
//! The View overlay renders a Complex note with markdown-it (`lib/markdown.ts`,
//! `breaks: true`, Obsidian's `==highlight==`, `- [ ]` tasks and `[[links]]`).
//! The peek draws the same note natively, so this turns the same source into a
//! flat list of blocks — one per heading, paragraph, list item, task, quote
//! line, code line or table row — each a run of styled spans. What the peek
//! does not draw is decided here:
//!
//! - **Pictures are left out** (an image's alt text included): a peek is text.
//! - **Code blocks are plain lines**, one block per line, in the body face.
//! - **Tables are plain lines**, one per row, cells joined with " · ".
//!
//! Parsed only when a peek opens, never at refresh.

use pulldown_cmark::{CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

/// How a run of text is set.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Style {
    pub bold: bool,
    pub italic: bool,
    pub strike: bool,
    pub highlight: bool,
    pub code: bool,
    pub link: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Span {
    pub text: String,
    pub style: Style,
}

#[derive(Debug, Clone, PartialEq)]
pub enum BlockKind {
    Paragraph,
    /// 1 to 6.
    Heading(u8),
    /// A list item, with its marker: "•" or "3.".
    Item(String),
    /// A task line, ticked or not.
    Task(bool),
    /// A line inside a blockquote or a callout.
    Quote,
    /// One line of a code block.
    Code,
    Rule,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Block {
    pub kind: BlockKind,
    /// Nesting: list depth, so a nested item is indented under its parent.
    pub depth: u8,
    /// The text. A `"\n"` span is a line break inside the block (markdown-it
    /// runs with `breaks: true`, so a single newline breaks the line).
    pub spans: Vec<Span>,
}

impl Block {
    fn new(kind: BlockKind, depth: u8) -> Block {
        Block {
            kind,
            depth,
            spans: Vec::new(),
        }
    }

    /// The block's text with no styling — for tests and for a square's
    /// initials.
    pub fn plain(&self) -> String {
        self.spans.iter().map(|s| s.text.as_str()).collect()
    }
}

/// Parses `markdown` into blocks.
pub fn parse(markdown: &str) -> Vec<Block> {
    let options =
        Options::ENABLE_TASKLISTS | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TABLES;
    let mut blocks: Vec<Block> = Vec::new();
    let mut current: Option<Block> = None;
    let mut style = Style::default();
    // Each open list: the next number for an ordered one, None for bullets.
    let mut lists: Vec<Option<u64>> = Vec::new();
    let mut quote = 0usize;
    let mut code_block = false;
    let mut image = 0usize;
    let mut row: Option<Vec<String>> = None;
    let mut cell = String::new();
    // An item whose first paragraph has not started yet: that paragraph is
    // the item's own text, not a new block.
    let mut item_open = false;

    fn flush(blocks: &mut Vec<Block>, current: &mut Option<Block>) {
        if let Some(block) = current.take() {
            let empty = block.spans.iter().all(|s| s.text.trim().is_empty());
            if !empty || matches!(block.kind, BlockKind::Rule | BlockKind::Task(_)) {
                blocks.push(block);
            }
        }
    }
    let depth = |lists: &Vec<Option<u64>>| lists.len().saturating_sub(1) as u8;

    for event in Parser::new_ext(markdown, options) {
        if image > 0 {
            match event {
                Event::Start(Tag::Image { .. }) => image += 1,
                Event::End(TagEnd::Image) => image -= 1,
                _ => {}
            }
            continue;
        }
        match event {
            Event::Start(Tag::Heading { level, .. }) => {
                flush(&mut blocks, &mut current);
                let level = match level {
                    HeadingLevel::H1 => 1,
                    HeadingLevel::H2 => 2,
                    HeadingLevel::H3 => 3,
                    HeadingLevel::H4 => 4,
                    HeadingLevel::H5 => 5,
                    HeadingLevel::H6 => 6,
                };
                current = Some(Block::new(BlockKind::Heading(level), 0));
            }
            Event::Start(Tag::Paragraph) => {
                if item_open {
                    item_open = false;
                } else {
                    flush(&mut blocks, &mut current);
                    let kind = if quote > 0 {
                        BlockKind::Quote
                    } else {
                        BlockKind::Paragraph
                    };
                    // A later paragraph inside an item sits at its depth + 1.
                    let indent = if lists.is_empty() {
                        0
                    } else {
                        depth(&lists) + 1
                    };
                    current = Some(Block::new(kind, indent));
                }
            }
            Event::Start(Tag::List(start)) => {
                flush(&mut blocks, &mut current);
                item_open = false;
                lists.push(start);
            }
            Event::End(TagEnd::List(_)) => {
                flush(&mut blocks, &mut current);
                lists.pop();
            }
            Event::Start(Tag::Item) => {
                flush(&mut blocks, &mut current);
                let marker = match lists.last_mut() {
                    Some(Some(next)) => {
                        let marker = format!("{next}.");
                        *next += 1;
                        marker
                    }
                    _ => "\u{2022}".to_string(),
                };
                current = Some(Block::new(BlockKind::Item(marker), depth(&lists)));
                item_open = true;
            }
            Event::TaskListMarker(done) => {
                if let Some(block) = current.as_mut() {
                    block.kind = BlockKind::Task(done);
                }
            }
            Event::Start(Tag::BlockQuote(_)) => {
                flush(&mut blocks, &mut current);
                quote += 1;
            }
            Event::End(TagEnd::BlockQuote(_)) => {
                flush(&mut blocks, &mut current);
                quote = quote.saturating_sub(1);
            }
            Event::Start(Tag::CodeBlock(kind)) => {
                flush(&mut blocks, &mut current);
                let _ = matches!(kind, CodeBlockKind::Fenced(_));
                code_block = true;
            }
            Event::End(TagEnd::CodeBlock) => {
                code_block = false;
            }
            Event::Start(Tag::Table(_)) => flush(&mut blocks, &mut current),
            Event::Start(Tag::TableHead) | Event::Start(Tag::TableRow) => row = Some(Vec::new()),
            Event::Start(Tag::TableCell) => cell.clear(),
            Event::End(TagEnd::TableCell) => {
                if let Some(row) = row.as_mut() {
                    row.push(cell.trim().to_string());
                }
            }
            Event::End(TagEnd::TableHead) | Event::End(TagEnd::TableRow) => {
                if let Some(cells) = row.take() {
                    let mut block = Block::new(BlockKind::Paragraph, 0);
                    block.spans.push(Span {
                        text: cells.join(" \u{b7} "),
                        style: Style::default(),
                    });
                    blocks.push(block);
                }
            }
            Event::Start(Tag::Image { .. }) => image = 1,
            Event::Start(Tag::Strong) => style.bold = true,
            Event::End(TagEnd::Strong) => style.bold = false,
            Event::Start(Tag::Emphasis) => style.italic = true,
            Event::End(TagEnd::Emphasis) => style.italic = false,
            Event::Start(Tag::Strikethrough) => style.strike = true,
            Event::End(TagEnd::Strikethrough) => style.strike = false,
            Event::Start(Tag::Link { .. }) => style.link = true,
            Event::End(TagEnd::Link) => style.link = false,
            Event::Rule => {
                flush(&mut blocks, &mut current);
                blocks.push(Block::new(BlockKind::Rule, 0));
            }
            Event::Text(text) | Event::Html(text) | Event::InlineHtml(text) => {
                if row.is_some() {
                    cell.push_str(&text);
                } else if code_block {
                    for line in text.trim_end_matches('\n').split('\n') {
                        let mut block = Block::new(BlockKind::Code, 0);
                        block.spans.push(Span {
                            text: line.to_string(),
                            style: Style::default(),
                        });
                        blocks.push(block);
                    }
                } else {
                    push_text(&mut current, &text, style, quote);
                }
            }
            Event::Code(text) => {
                if row.is_some() {
                    cell.push_str(&text);
                } else {
                    let code = Style {
                        code: true,
                        ..style
                    };
                    push_text(&mut current, &text, code, quote);
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if let Some(block) = current.as_mut() {
                    block.spans.push(Span {
                        text: "\n".into(),
                        style,
                    });
                }
            }
            Event::End(TagEnd::Paragraph)
            | Event::End(TagEnd::Heading(_))
            | Event::End(TagEnd::Item) => {
                flush(&mut blocks, &mut current);
                item_open = false;
            }
            _ => {}
        }
    }
    flush(&mut blocks, &mut current);

    for block in &mut blocks {
        block.spans = obsidian_extras(std::mem::take(&mut block.spans));
        strip_callout_marker(block);
    }
    blocks
}

fn push_text(current: &mut Option<Block>, text: &str, style: Style, quote: usize) {
    let block = current.get_or_insert_with(|| {
        Block::new(
            if quote > 0 {
                BlockKind::Quote
            } else {
                BlockKind::Paragraph
            },
            0,
        )
    });
    block.spans.push(Span {
        text: text.to_string(),
        style,
    });
}

/// `==highlight==` and `[[link|alias]]`, which CommonMark leaves as text:
/// `lib/markdown.ts` adds both to markdown-it. A highlight pairs on one line
/// with no space inside its ends; a link shows its alias, else its target.
fn obsidian_extras(spans: Vec<Span>) -> Vec<Span> {
    // The parser hands `[[` and `]]` over as separate text events; join runs
    // of one style first so a link or a highlight is found whole.
    let mut merged: Vec<Span> = Vec::new();
    for span in spans {
        push(&mut merged, &span.text, span.style, false);
    }
    let spans = merged;
    let mut out: Vec<Span> = Vec::new();
    let mut highlight = false;
    // Only pair `==` when the block has an even number of them outside code,
    // so a stray one stays literal, as markdown-it leaves it.
    let marks: usize = spans
        .iter()
        .filter(|s| !s.style.code)
        .map(|s| s.text.matches("==").count())
        .sum();
    let pair = marks >= 2 && marks.is_multiple_of(2);

    for span in spans {
        if span.style.code {
            out.push(span);
            continue;
        }
        let mut rest = span.text.as_str();
        while !rest.is_empty() {
            let next_mark = if pair { rest.find("==") } else { None };
            let next_link = rest.find("[[").filter(|&i| rest[i..].contains("]]"));
            let cut = [next_mark, next_link].into_iter().flatten().min();
            let Some(at) = cut else {
                push(&mut out, rest, span.style, highlight);
                break;
            };
            push(&mut out, &rest[..at], span.style, highlight);
            if Some(at) == next_mark {
                highlight = !highlight;
                rest = &rest[at + 2..];
            } else {
                let body = &rest[at + 2..];
                let end = body.find("]]").unwrap_or(body.len());
                let inner = &body[..end];
                let shown = inner.split_once('|').map(|(_, a)| a).unwrap_or(inner);
                let link = Style {
                    link: true,
                    ..span.style
                };
                push(&mut out, shown, link, highlight);
                rest = body.get(end + 2..).unwrap_or("");
            }
        }
    }
    out
}

fn push(out: &mut Vec<Span>, text: &str, style: Style, highlight: bool) {
    if text.is_empty() {
        return;
    }
    let style = Style {
        highlight: style.highlight || highlight,
        ..style
    };
    match out.last_mut() {
        Some(last) if last.style == style && last.text != "\n" && text != "\n" => {
            last.text.push_str(text)
        }
        _ => out.push(Span {
            text: text.to_string(),
            style,
        }),
    }
}

/// A callout's `[!note]` head reads as its title, as `lib/callouts.ts` shows it.
fn strip_callout_marker(block: &mut Block) {
    if block.kind != BlockKind::Quote {
        return;
    }
    let Some(first) = block.spans.first_mut() else {
        return;
    };
    let trimmed = first.text.trim_start();
    if let Some(rest) = trimmed.strip_prefix("[!") {
        if let Some((kind, after)) = rest.split_once(']') {
            let title = after.trim_start_matches(['+', '-']).trim();
            let mut name = kind.to_string();
            if let Some(c) = name.get_mut(0..1) {
                c.make_ascii_uppercase();
            }
            first.text = if title.is_empty() {
                name
            } else {
                title.to_string()
            };
            first.style.bold = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(blocks: &[Block]) -> Vec<BlockKind> {
        blocks.iter().map(|b| b.kind.clone()).collect()
    }

    #[test]
    fn headings_paragraphs_and_lists_become_blocks() {
        let blocks =
            parse("# Plan\n\nSome text\n\n- one\n- two\n  - nested\n\n1. first\n2. second");
        assert_eq!(
            kinds(&blocks),
            vec![
                BlockKind::Heading(1),
                BlockKind::Paragraph,
                BlockKind::Item("\u{2022}".into()),
                BlockKind::Item("\u{2022}".into()),
                BlockKind::Item("\u{2022}".into()),
                BlockKind::Item("1.".into()),
                BlockKind::Item("2.".into()),
            ]
        );
        assert_eq!(blocks[4].depth, 1, "nested under its parent");
        assert_eq!(blocks[4].plain(), "nested");
    }

    #[test]
    fn tasks_keep_their_tick() {
        let blocks = parse("- [x] milk\n- [ ] eggs\n  - [ ] free range");
        assert_eq!(
            kinds(&blocks),
            vec![
                BlockKind::Task(true),
                BlockKind::Task(false),
                BlockKind::Task(false)
            ]
        );
        assert_eq!(blocks[2].depth, 1);
        assert_eq!(blocks[0].plain(), "milk");
    }

    #[test]
    fn bold_italic_strike_and_code_are_styles_on_spans() {
        let blocks = parse("a **bold** and *it* and ~~gone~~ and `x`");
        let styled: Vec<(String, Style)> = blocks[0]
            .spans
            .iter()
            .map(|s| (s.text.clone(), s.style))
            .collect();
        assert!(styled.contains(&(
            "bold".into(),
            Style {
                bold: true,
                ..Style::default()
            }
        )));
        assert!(styled.iter().any(|(t, s)| t == "it" && s.italic));
        assert!(styled.iter().any(|(t, s)| t == "gone" && s.strike));
        assert!(styled.iter().any(|(t, s)| t == "x" && s.code));
    }

    #[test]
    fn highlights_and_wiki_links_are_read_as_lib_markdown_reads_them() {
        let blocks = parse("buy ==oat milk== and see [[Shopping|the list]] or [[Plans]]");
        let spans = &blocks[0].spans;
        assert!(spans
            .iter()
            .any(|s| s.text == "oat milk" && s.style.highlight));
        assert!(spans.iter().any(|s| s.text == "the list" && s.style.link));
        assert!(spans.iter().any(|s| s.text == "Plans" && s.style.link));
        assert_eq!(blocks[0].plain(), "buy oat milk and see the list or Plans");
    }

    #[test]
    fn a_stray_double_equals_stays_literal() {
        let blocks = parse("a == b");
        assert_eq!(blocks[0].plain(), "a == b");
        assert!(blocks[0].spans.iter().all(|s| !s.style.highlight));
    }

    #[test]
    fn a_single_newline_breaks_the_line_as_breaks_true_does() {
        let blocks = parse("line one\nline two");
        assert_eq!(blocks.len(), 1);
        assert!(blocks[0].spans.iter().any(|s| s.text == "\n"));
    }

    #[test]
    fn pictures_are_left_out_and_code_and_tables_are_plain_lines() {
        let blocks = parse(
            "![a cat](cat.png)\n\n```\nlet a = 1;\nlet b = 2;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |",
        );
        let plain: Vec<String> = blocks.iter().map(Block::plain).collect();
        assert!(!plain.iter().any(|p| p.contains("cat")), "{plain:?}");
        assert!(plain.contains(&"let a = 1;".to_string()));
        assert!(plain.contains(&"let b = 2;".to_string()));
        assert!(plain.contains(&"A \u{b7} B".to_string()));
        assert!(plain.contains(&"1 \u{b7} 2".to_string()));
    }

    #[test]
    fn a_callout_reads_as_its_title_in_a_quote() {
        let blocks = parse("> [!tip] Bring a jacket\n> it will rain");
        assert_eq!(blocks[0].kind, BlockKind::Quote);
        assert!(blocks[0].plain().starts_with("Bring a jacket"));
    }

    #[test]
    fn raw_html_is_shown_as_text_never_parsed() {
        let blocks = parse("<b>hi</b>");
        assert!(blocks[0].plain().contains("<b>"));
    }
}
