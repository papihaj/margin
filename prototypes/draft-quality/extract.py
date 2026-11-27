import re, sys
from html.parser import HTMLParser

class Text(HTMLParser):
    BLOCK = {"p", "li", "h1", "h2", "h3", "h4", "pre", "dd", "dt"}
    SKIP = {"script", "style", "nav", "footer", "header", "svg", "aside"}
    def __init__(self):
        super().__init__()
        self.skip = 0
        self.buf = []
        self.blocks = []
        self.title = ""
        self.in_title = False
    def flush(self):
        t = re.sub(r"\s+", " ", "".join(self.buf)).strip()
        if t:
            self.blocks.append(t)
        self.buf = []
    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP: self.skip += 1
        if tag == "title" and not self.title: self.in_title = True
        if tag in self.BLOCK: self.flush()
    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip: self.skip -= 1
        if tag == "title": self.in_title = False
        if tag in self.BLOCK: self.flush()
    def handle_data(self, d):
        if self.in_title: self.title += d
        elif not self.skip: self.buf.append(d)

for path in sys.argv[1:]:
    p = Text()
    p.feed(open(path, encoding="utf-8", errors="replace").read())
    p.flush()
    out = path.rsplit(".", 1)[0] + ".txt"
    open(out, "w").write("TITLE: " + p.title.strip() + "\n" + "\n".join(p.blocks) + "\n")
    print(out, len(p.blocks))
