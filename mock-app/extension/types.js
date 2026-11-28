globalThis.learnTypes = {
  families: [["Paper", [["fold", "Folded corner"], ["lined", "Lined"], ["grid", "Graph paper"], ["dots", "Dot grid"], ["legal", "Legal pad"], ["torn", "Torn edge"], ["kraft", "Kraft wrap"], ["watercolour", "Watercolour"]]], ["Tape and pins", [["washi", "Washi tape"], ["corners", "Two tapes"], ["pin", "Push pin"], ["paperclip", "Paper clip"], ["binder", "Binder clip"], ["staple", "Stapled"], ["magnet", "Fridge magnet"], ["photo", "Photo corners"]]], ["Travel", [["boarding", "Boarding pass"], ["ticket", "Admit one"], ["luggage", "Luggage tag"], ["postcard", "Postcard"], ["airmail", "Airmail"], ["map", "Trail map"], ["stamp", "Passport stamp"], ["metro", "Metro line"]]], ["Office", [["index", "Index card"], ["folder", "File folder"], ["receipt", "Receipt"], ["spiral", "Spiral notebook"], ["looseleaf", "Loose leaf"], ["clipboard", "Clipboard"], ["memo", "Office memo"], ["rolodex", "Rolodex"]]], ["Study", [["blueprint", "Blueprint"], ["chalk", "Whiteboard"], ["composition", "Composition book"], ["music", "Sheet music"], ["isometric", "Isometric"], ["element", "Periodic tile"], ["ruler", "Ruler"], ["highlighter", "Highlighter"]]], ["Screen and retro", [["terminal", "Code prompt"], ["browser", "Search bar"], ["chat", "Chat bubble"], ["polaroid", "Polaroid"], ["film", "Film strip"], ["cassette", "Cassette"], ["floppy", "Floppy disk"], ["pixel", "Pixel frame"]]], ["Shapes", [["scallop", "Scalloped"], ["bookmark", "Bookmark"], ["notched", "Notched"], ["arch", "Arch window"], ["squircle", "Soft square"], ["pricetag", "Price tag"], ["stack", "Layered"], ["flag", "Pennant"]]], ["Pattern and mood", [["gingham", "Gingham"], ["polka", "Polka dots"], ["candy", "Candy stripe"], ["waves", "Waves"], ["sunset", "Sunset"], ["mountain", "Mountains"], ["night", "Stars"], ["confetti", "Confetti"]]]],
  css: `
.paper.style-fold{--accent:#e8b923}
.paper.style-fold{padding-top:24px} .paper.style-fold::before{content:"";position:absolute;left:0;right:0;top:0;height:9px;background:var(--second)} .paper.style-fold::after{content:"";position:absolute;right:0;bottom:0;width:36px;height:36px;background:linear-gradient(135deg,var(--accent) 50%,var(--second) 50%)} .paper.style-fold .link{padding-right:28px}
.paper.style-lined{--accent:#e5635f}
.paper.style-lined{padding-left:38px;background:linear-gradient(90deg,transparent 26px,var(--accent) 26px 28px,transparent 28px),var(--wash)} .paper.style-lined .words{line-height:24px;background:repeating-linear-gradient(transparent 0 23px,color-mix(in srgb,var(--second) 50%,transparent) 23px 24px) local}
.paper.style-grid{--accent:#2f9e77}
.paper.style-grid{background:linear-gradient(color-mix(in srgb,var(--second) 25%,transparent) 1px,transparent 1px) 0 0/18px 18px,linear-gradient(90deg,color-mix(in srgb,var(--second) 25%,transparent) 1px,transparent 1px) 0 0/18px 18px,var(--wash)}
.paper.style-dots{--accent:#8a7a55}
.paper.style-dots{background:radial-gradient(color-mix(in srgb,var(--accent) 55%,transparent) 1.3px,transparent 1.8px) 0 0/16px 16px,var(--wash)} .paper.style-dots::before{content:"";position:absolute;left:18px;top:0;width:34px;height:12px;background:var(--second)}
.paper.style-legal{--accent:#d4483b}
.paper.style-legal{padding:40px 14px 12px 36px;background:linear-gradient(90deg,transparent 24px,var(--accent) 24px 25px,transparent 25px 27px,var(--accent) 27px 28px,transparent 28px),var(--wash)} .paper.style-legal .words{line-height:22px;background:repeating-linear-gradient(transparent 0 21px,color-mix(in srgb,var(--second) 40%,transparent) 21px 22px) local} .paper.style-legal::before{content:"";position:absolute;inset:0 0 auto 0;height:24px;background:var(--accent)}
.paper.style-torn{--accent:#9b7b4b}
.paper.style-torn{padding-bottom:26px;clip-path:polygon(0 0,100% 0,100% 92%,94% 96%,87% 93%,80% 99%,72% 94%,64% 97%,55% 92%,47% 98%,39% 94%,30% 99%,22% 93%,14% 97%,7% 92%,0 96%)} .paper.style-torn::before{content:"";position:absolute;left:18px;right:18px;top:10px;height:3px;background:var(--second)}
.paper.style-kraft{--accent:#c69a62}
.paper.style-kraft{padding:24px;background:repeating-linear-gradient(93deg,transparent 0 3px,rgba(90,60,25,.07) 3px 4px),var(--wash)} .paper.style-kraft::before{content:"";position:absolute;inset:9px;border:2px dashed var(--accent);opacity:.55}
.paper.style-watercolour{--accent:#f28ab2}
.paper.style-watercolour{background:radial-gradient(circle at 100% 100%,color-mix(in srgb,var(--accent) 22%,transparent) 0 62px,transparent 63px),radial-gradient(circle at 0 0,color-mix(in srgb,var(--accent) 34%,transparent) 0 40px,transparent 41px),var(--wash)}
.paper.style-washi{--accent:#4fbf9a}
.paper.style-washi{padding-top:28px} .paper.style-washi::before{content:"";position:absolute;top:-11px;left:48px;width:102px;height:26px;rotate:-4deg;background:repeating-linear-gradient(45deg,var(--accent) 0 8px,var(--second) 8px 16px)}
.paper.style-corners{--accent:#f6b93b}
.paper.style-corners{padding-top:30px} .paper.style-corners::before{content:"";position:absolute;top:2px;left:-18px;width:70px;height:19px;rotate:-42deg;background:var(--accent);opacity:.85} .paper.style-corners::after{content:"";position:absolute;top:2px;right:-18px;width:70px;height:19px;rotate:42deg;background:var(--accent);opacity:.85}
.paper.style-pin{--accent:#e0453c}
.paper.style-pin{padding-top:28px} .paper.style-pin::before{content:"";position:absolute;top:-9px;left:89px;width:20px;height:20px;border-radius:50%;background:var(--accent);box-shadow:1px 5px 5px rgba(0,0,0,.35)}
.paper.style-paperclip{--accent:#7c8798}
.paper.style-paperclip{padding-top:48px} .paper.style-paperclip::before{content:"";position:absolute;top:-12px;right:22px;width:15px;height:50px;border:3px solid var(--accent);border-radius:10px} .paper.style-paperclip::after{content:"";position:absolute;top:-3px;right:26px;width:7px;height:32px;border:3px solid var(--accent);border-radius:7px}
.paper.style-binder{--accent:#8f95b8}
.paper.style-binder{padding-top:36px} .paper.style-binder::before{content:"";position:absolute;top:-2px;left:68px;width:62px;height:24px;background:var(--accent);clip-path:polygon(12% 0,88% 0,100% 100%,0 100%)} .paper.style-binder::after{content:"";position:absolute;top:-15px;left:84px;width:24px;height:18px;border:3px solid var(--accent);border-bottom:0;border-radius:12px 12px 0 0}
.paper.style-staple{--accent:#69737f}
.paper.style-staple{padding-top:30px} .paper.style-staple::before{content:"";position:absolute;top:12px;left:16px;width:30px;height:5px;rotate:-38deg;border-radius:3px;background:var(--accent);box-shadow:0 1px 1px #0006} .paper.style-staple::after{content:"";position:absolute;top:0;right:0;width:100%;height:5px;background:var(--second)}
.paper.style-magnet{--accent:#ef5b4c}
.paper.style-magnet{padding-top:40px} .paper.style-magnet::before{content:"";position:absolute;top:9px;left:83px;width:26px;height:26px;border-radius:50%;border:3px solid var(--second);background:var(--accent);box-shadow:0 4px 5px #0004}
.paper.style-photo{--accent:#a9b4c8}
.paper.style-photo{padding:26px;background:linear-gradient(135deg,var(--accent) 17px,transparent 17px),linear-gradient(225deg,var(--accent) 17px,transparent 17px),linear-gradient(45deg,var(--accent) 17px,transparent 17px),linear-gradient(315deg,var(--accent) 17px,transparent 17px),var(--wash)} .paper.style-photo::before{content:"";position:absolute;inset:11px;border:1px solid var(--second)}
.paper.style-boarding{--accent:#4f83c9}
.paper.style-boarding{padding-right:48px;background:radial-gradient(circle at calc(100% - 34px) 0,#fff 8px,transparent 8.5px),radial-gradient(circle at calc(100% - 34px) 100%,#fff 8px,transparent 8.5px),linear-gradient(var(--second),var(--second)) 100% 0/33px 100% no-repeat,var(--wash)} .paper.style-boarding::before{content:"";position:absolute;top:14px;bottom:14px;right:33px;border-left:2px dashed #fff}
.paper.style-ticket{--accent:#b0622d}
.paper.style-ticket{padding:42px 24px 24px;background:radial-gradient(circle at calc(100% - 30px) 24px,#fff 5px,var(--second) 5.5px 9px,transparent 9.5px),var(--wash)} .paper.style-ticket::before{content:"";position:absolute;inset:6px;border:4px double var(--accent);border-radius:10px}
.paper.style-luggage{--accent:#c2552b}
.paper.style-luggage{padding-top:50px;clip-path:polygon(22% 0,78% 0,100% 20%,100% 100%,0 100%,0 20%)} .paper.style-luggage::before{content:"";position:absolute;top:12px;left:89px;width:14px;height:14px;border-radius:50%;background:#fff;border:3px solid var(--accent)} .paper.style-luggage::after{content:"";position:absolute;left:0;right:0;top:40px;height:3px;background:var(--second)}
.paper.style-postcard{--accent:#2f7f8f}
.paper.style-postcard{padding-top:58px} .paper.style-postcard::before{content:"";position:absolute;top:12px;right:14px;width:32px;height:38px;border:3px dotted #fff;background:linear-gradient(var(--accent) 55%,var(--second) 55%)} .paper.style-postcard::after{content:"";position:absolute;top:16px;left:18px;width:96px;height:30px;background:repeating-linear-gradient(color-mix(in srgb,var(--accent) 60%,transparent) 0 2px,transparent 2px 12px)}
.paper.style-airmail{--accent:#d6453f}
.paper.style-airmail{padding:24px;background:linear-gradient(var(--paper),var(--paper)) padding-box,repeating-linear-gradient(135deg,var(--accent) 0 10px,#fff 10px 16px,var(--second) 16px 26px,#fff 26px 32px) border-box;border:9px solid transparent}
.paper.style-map{--accent:#5f8a3b}
.paper.style-map{background:repeating-radial-gradient(circle at 108% -8%,transparent 0 15px,color-mix(in srgb,var(--accent) 30%,transparent) 15px 17px),var(--wash)} .paper.style-map::before{content:"";position:absolute;left:18px;right:60px;top:11px;border-top:3px dashed var(--second)}
.paper.style-stamp{--accent:#8a3f6b}
.paper.style-stamp::before{content:"";position:absolute;right:10px;bottom:30px;width:74px;height:74px;border:4px double var(--accent);border-radius:50%;opacity:.35;rotate:-16deg} .paper.style-stamp::after{content:"";position:absolute;right:0;bottom:58px;width:104px;height:12px;border-block:3px solid var(--second);opacity:.35;rotate:-16deg}
.paper.style-metro{--accent:#e2483d}
.paper.style-metro{padding-left:42px;background:linear-gradient(90deg,transparent 17px,var(--accent) 17px 24px,transparent 24px),var(--wash)} .paper.style-metro::before{content:"";position:absolute;left:13px;top:24px;width:9px;height:9px;border:3px solid var(--second);border-radius:50%;background:#fff;box-shadow:0 60px 0 -3px #fff,0 60px 0 0 var(--second),0 120px 0 -3px #fff,0 120px 0 0 var(--second)}
.paper.style-index{--accent:#e0524a}
.paper.style-index{padding-top:40px;background:linear-gradient(transparent 28px,var(--accent) 28px 31px,transparent 31px),var(--wash)} .paper.style-index .words{line-height:22px;background:repeating-linear-gradient(transparent 0 21px,color-mix(in srgb,var(--second) 45%,transparent) 21px 22px) local}
.paper.style-folder{--accent:#d99a20}
.paper.style-folder{padding-top:42px;clip-path:polygon(0 0,46% 0,55% 13%,100% 13%,100% 100%,0 100%)} .paper.style-folder::before{content:"";position:absolute;left:0;right:0;top:26px;height:5px;background:var(--accent)}
.paper.style-receipt{--accent:#4a4f5c}
.paper.style-receipt{padding:26px 18px 24px;clip-path:polygon(0 4%,6% 0,12% 4%,18% 0,25% 4%,31% 0,37% 4%,43% 0,50% 4%,56% 0,62% 4%,68% 0,75% 4%,81% 0,87% 4%,93% 0,100% 4%,100% 96%,93% 100%,87% 96%,81% 100%,75% 96%,68% 100%,62% 96%,56% 100%,50% 96%,43% 100%,37% 96%,31% 100%,25% 96%,18% 100%,12% 96%,6% 100%,0 96%)} .paper.style-receipt .link{border-top:2px dashed var(--accent);padding-top:6px} .paper.style-receipt::before{content:"";position:absolute;left:18px;top:13px;width:54px;height:5px;background:var(--second)}
.paper.style-spiral{--accent:#6b5fc7}
.paper.style-spiral{padding-left:42px;background:linear-gradient(90deg,var(--second) 0 26px,transparent 26px),var(--wash)} .paper.style-spiral::before{content:"";position:absolute;left:3px;top:8px;bottom:8px;width:32px;background:repeating-linear-gradient(transparent 0 6px,var(--accent) 6px 11px,transparent 11px 20px);border-radius:6px}
.paper.style-looseleaf{--accent:#8ea0ba}
.paper.style-looseleaf{padding-left:46px;background:linear-gradient(90deg,transparent 33px,var(--second) 33px 35px,transparent 35px),var(--wash)} .paper.style-looseleaf .words{line-height:23px;background:repeating-linear-gradient(transparent 0 22px,color-mix(in srgb,var(--accent) 40%,transparent) 22px 23px) local} .paper.style-looseleaf::before{content:"";position:absolute;left:9px;top:24px;width:13px;height:13px;border-radius:50%;background:#b6bcc8;box-shadow:0 68px #b6bcc8,0 136px #b6bcc8}
.paper.style-clipboard{--accent:#8d99a6}
.paper.style-clipboard{padding:44px 24px 20px;border:9px solid var(--second);border-radius:12px} .paper.style-clipboard::before{content:"";position:absolute;top:-4px;left:56px;width:68px;height:24px;border-radius:5px 5px 10px 10px;background:linear-gradient(#e8edf2,var(--accent));box-shadow:0 2px 3px #0005}
.paper.style-memo{--accent:#7ca6e0}
.paper.style-memo{padding-top:50px} .paper.style-memo::before{content:"";position:absolute;inset:0 0 auto 0;height:30px;background:var(--accent)} .paper.style-memo::after{content:"";position:absolute;left:0;right:0;top:33px;height:4px;background:var(--second)}
.paper.style-rolodex{--accent:#d9714a}
.paper.style-rolodex{padding-bottom:34px;border-radius:18px 18px 0 0;border-top:9px solid var(--accent)} .paper.style-rolodex::before{content:"";position:absolute;bottom:0;left:46px;width:22px;height:16px;border-radius:8px 8px 0 0;background:#b6bcc8;box-shadow:84px 0 #b6bcc8}
.paper.style-blueprint{--accent:#2f6bff}
.paper.style-blueprint{background:linear-gradient(color-mix(in srgb,var(--accent) 26%,transparent) 1px,transparent 1px) 0 0/20px 20px,linear-gradient(90deg,color-mix(in srgb,var(--accent) 26%,transparent) 1px,transparent 1px) 0 0/20px 20px,var(--wash)} .paper.style-blueprint::before{content:"";position:absolute;inset:8px;border:1px solid var(--accent)}
.paper.style-chalk{--accent:#2f8f64}
.paper.style-chalk{padding:24px;border:9px solid var(--second);background:var(--wash)} .paper.style-chalk::before{content:"";position:absolute;right:14px;bottom:3px;width:30px;height:7px;border-radius:2px;background:var(--accent)}
.paper.style-composition{--accent:#9aa3b8}
.paper.style-composition{padding-left:48px;background:radial-gradient(circle at 30% 30%,#fff 1px,transparent 2px) 0 0/9px 11px,linear-gradient(90deg,var(--accent) 0 30px,var(--second) 30px 35px,transparent 35px),var(--wash);background-size:9px 11px,100% 100%,100% 100%;background-repeat:repeat-y,no-repeat,no-repeat}
.paper.style-music{--accent:#3d3548}
.paper.style-music{padding-top:62px} .paper.style-music::before{content:"";position:absolute;left:14px;right:14px;top:16px;height:33px;background:repeating-linear-gradient(var(--accent) 0 1px,transparent 1px 8px)} .paper.style-music::after{content:"";position:absolute;left:36px;top:36px;width:11px;height:8px;border-radius:50%;background:var(--second);box-shadow:44px -8px var(--second),92px -3px var(--second),128px -17px var(--second)}
.paper.style-isometric{--accent:#3aa0b5}
.paper.style-isometric{background:repeating-linear-gradient(30deg,transparent 0 17px,color-mix(in srgb,var(--accent) 25%,transparent) 17px 18px),repeating-linear-gradient(150deg,transparent 0 17px,color-mix(in srgb,var(--accent) 25%,transparent) 17px 18px),var(--wash)} .paper.style-isometric::before{content:"";position:absolute;right:14px;bottom:30px;width:30px;height:34px;background:var(--second);clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)}
.paper.style-element{--accent:#52b28e}
.paper.style-element{padding-top:62px;border:5px solid var(--accent)} .paper.style-element::before{content:"";position:absolute;left:12px;top:10px;width:36px;height:36px;background:var(--accent);border-radius:5px}
.paper.style-ruler{--accent:#8a6d12}
.paper.style-ruler{padding-top:40px;background:repeating-linear-gradient(90deg,var(--accent) 0 1px,transparent 1px 7px) 0 0/100% 10px no-repeat,repeating-linear-gradient(90deg,var(--accent) 0 2px,transparent 2px 35px) 0 0/100% 19px no-repeat,var(--wash)} .paper.style-ruler::before{content:"";position:absolute;left:0;right:0;bottom:0;height:6px;background:var(--second)}
.paper.style-highlighter{--accent:#ffe44d}
.paper.style-highlighter .words{text-decoration:underline;text-decoration-color:color-mix(in srgb,var(--accent) 50%,transparent);text-decoration-thickness:.55em;text-underline-offset:-.12em;text-decoration-skip-ink:none} .paper.style-highlighter::before{content:"";position:absolute;left:18px;bottom:34px;width:74px;height:9px;border-radius:5px;background:var(--accent)}
.paper.style-terminal{--accent:#35c46a}
.paper.style-terminal{padding-top:42px;border-radius:10px} .paper.style-terminal::before{content:"";position:absolute;left:15px;top:15px;width:10px;height:10px;border-top:3px solid var(--accent);border-right:3px solid var(--accent);rotate:45deg} .paper.style-terminal::after{content:"";position:absolute;left:34px;top:24px;width:18px;height:3px;background:var(--second)}
.paper.style-browser{--accent:#5a6ee0}
.paper.style-browser{padding-top:50px;border-radius:12px} .paper.style-browser::before{content:"";position:absolute;left:14px;right:30px;top:13px;height:24px;border:2px solid var(--accent);border-radius:12px} .paper.style-browser::after{content:"";position:absolute;left:24px;top:20px;width:9px;height:9px;border:2px solid var(--accent);border-radius:50%;box-shadow:5px 5px 0 -3px var(--accent)}
.paper.style-chat{--accent:#2f86f6}
.paper.style-chat{padding-top:32px;padding-bottom:32px;border-radius:26px;clip-path:polygon(0 0,100% 0,100% 90%,34% 90%,14% 100%,17% 90%,0 90%)}
.paper.style-polaroid{--accent:#ff8a65}
.paper.style-polaroid{padding-top:70px} .paper.style-polaroid::before{content:"";position:absolute;left:10px;right:10px;top:10px;height:48px;background:var(--second)}
.paper.style-film{--accent:#a7aab8}
.paper.style-film{padding:36px 18px 32px} .paper.style-film::before{content:"";position:absolute;inset:0 0 auto 0;height:22px;background:repeating-linear-gradient(90deg,transparent 0 8px,#fff 8px 17px,transparent 17px 22px) 0 6px/100% 10px no-repeat,var(--accent)} .paper.style-film::after{content:"";position:absolute;inset:auto 0 0 0;height:22px;background:repeating-linear-gradient(90deg,transparent 0 8px,#fff 8px 17px,transparent 17px 22px) 0 6px/100% 10px no-repeat,var(--accent)}
.paper.style-cassette{--accent:#e0457b}
.paper.style-cassette{padding:20px 20px 52px;border-radius:12px;border-top:12px solid var(--accent)} .paper.style-cassette .link{order:-1;margin:0 0 6px} .paper.style-cassette::before{content:"";position:absolute;left:36px;right:36px;bottom:10px;height:32px;border-radius:16px;background:radial-gradient(circle at 18px 16px,#fff 6px,var(--accent) 7px 10px,transparent 10.5px),radial-gradient(circle at calc(100% - 18px) 16px,#fff 6px,var(--accent) 7px 10px,transparent 10.5px),var(--second)}
.paper.style-floppy{--accent:#4152b8}
.paper.style-floppy{padding-top:62px;clip-path:polygon(0 0,86% 0,100% 14%,100% 100%,0 100%)} .paper.style-floppy::before{content:"";position:absolute;left:40px;top:0;width:110px;height:44px;background:linear-gradient(90deg,transparent 70px,var(--accent) 70px 90px,transparent 90px),var(--second)}
.paper.style-pixel{--accent:#6a3df0}
.paper.style-pixel{padding:26px;box-shadow:inset 0 0 0 5px var(--accent),inset 0 0 0 10px var(--second);clip-path:polygon(8px 0,calc(100% - 8px) 0,calc(100% - 8px) 8px,100% 8px,100% calc(100% - 8px),calc(100% - 8px) calc(100% - 8px),calc(100% - 8px) 100%,8px 100%,8px calc(100% - 8px),0 calc(100% - 8px),0 8px,8px 8px)}
.paper.style-scallop{--accent:#e56a9a}
.paper.style-scallop{padding:26px;-webkit-mask:radial-gradient(circle 9px,#000 98%,transparent) 0 0/18px 18px round,linear-gradient(#000 0 0) 50%/calc(100% - 18px) calc(100% - 18px) no-repeat;mask:radial-gradient(circle 9px,#000 98%,transparent) 0 0/18px 18px round,linear-gradient(#000 0 0) 50%/calc(100% - 18px) calc(100% - 18px) no-repeat} .paper.style-scallop::before{content:"";position:absolute;inset:15px;border:2px dotted var(--accent)}
.paper.style-bookmark{--accent:#168f80}
.paper.style-bookmark{padding-bottom:42px;clip-path:polygon(0 0,100% 0,100% 100%,50% 84%,0 100%);padding-top:34px} .paper.style-bookmark::before{content:"";position:absolute;left:0;right:0;top:0;height:10px;background:var(--accent)} .paper.style-bookmark::after{content:"";position:absolute;right:22px;top:0;width:12px;height:30px;background:var(--second);clip-path:polygon(0 0,100% 0,100% 100%,50% 75%,0 100%)}
.paper.style-notched{--accent:#6d55d9}
.paper.style-notched{padding:26px;clip-path:polygon(16px 0,calc(100% - 16px) 0,100% 16px,100% calc(100% - 16px),calc(100% - 16px) 100%,16px 100%,0 calc(100% - 16px),0 16px)} .paper.style-notched::before{content:"";position:absolute;left:26px;right:26px;top:10px;height:5px;background:var(--accent)} .paper.style-notched::after{content:"";position:absolute;left:26px;right:26px;bottom:6px;height:5px;background:var(--second)}
.paper.style-arch{--accent:#c9702e}
.paper.style-arch{padding-top:56px;border-radius:99px 99px 6px 6px} .paper.style-arch::before{content:"";position:absolute;left:12px;right:12px;top:12px;height:34px;border:3px solid var(--accent);border-bottom:0;border-radius:90px 90px 0 0}
.paper.style-squircle{--accent:#2aa7d8}
.paper.style-squircle{padding:26px;border-radius:44px} .paper.style-squircle::before{content:"";position:absolute;left:76px;bottom:6px;width:46px;height:5px;border-radius:3px;background:var(--second)}
.paper.style-pricetag{--accent:#5c8f23}
.paper.style-pricetag{padding-left:46px;clip-path:polygon(16% 0,100% 0,100% 100%,16% 100%,0 50%)} .paper.style-pricetag::before{content:"";position:absolute;left:16px;top:92px;width:11px;height:11px;border:3px solid var(--accent);border-radius:50%;background:#fff} .paper.style-pricetag::after{content:"";position:absolute;right:0;top:0;bottom:0;width:9px;background:var(--second)}
.paper.style-stack{--accent:#f29f38}
.paper.style-stack{padding-right:30px;padding-bottom:26px;box-shadow:inset -8px -8px 0 var(--accent),inset -16px -16px 0 var(--second)}
.paper.style-flag{--accent:#d94b3a}
.paper.style-flag{padding-left:24px;padding-right:46px;clip-path:polygon(0 0,100% 0,84% 50%,100% 100%,0 100%)} .paper.style-flag::before{content:"";position:absolute;left:0;top:0;bottom:0;width:9px;background:var(--second)} .paper.style-flag::after{content:"";position:absolute;left:9px;top:0;bottom:0;width:4px;background:var(--accent)}
.paper.style-gingham{--accent:#e8636a}
.paper.style-gingham{padding:30px;background:linear-gradient(color-mix(in srgb,var(--accent) 30%,transparent) 50%,transparent 50%) 0 0/24px 24px,linear-gradient(90deg,color-mix(in srgb,var(--accent) 30%,transparent) 50%,transparent 50%) 0 0/24px 24px,var(--wash)} .paper.style-gingham .words{background:var(--paper);box-shadow:0 0 0 6px var(--paper)} .paper.style-gingham .link{background:var(--paper);opacity:1;margin-top:10px;padding:2px 6px}
.paper.style-polka{--accent:#ff8f5e}
.paper.style-polka{background:radial-gradient(color-mix(in srgb,var(--accent) 55%,transparent) 6px,transparent 6.5px) 0 0/44px 44px,radial-gradient(color-mix(in srgb,var(--second) 50%,transparent) 4px,transparent 4.5px) 22px 22px/44px 44px,var(--wash)}
.paper.style-candy{--accent:#ff7aa8}
.paper.style-candy{padding:12px} .paper.style-candy .words{padding:10px 10px 0} .paper.style-candy .link{padding:0 10px 6px} .paper.style-candy{background:linear-gradient(var(--paper),var(--paper)) 50%/calc(100% - 20px) calc(100% - 20px) no-repeat,repeating-linear-gradient(135deg,var(--accent) 0 11px,var(--second) 11px 22px)}
.paper.style-waves{--accent:#3f9fd8}
.paper.style-waves{padding-bottom:44px;background:radial-gradient(circle at 50% 100%,var(--accent) 17px,transparent 17.5px) 0 100%/33px 22px repeat-x,var(--wash)} .paper.style-waves .link{position:absolute;left:18px;right:18px;bottom:24px}
.paper.style-sunset{--accent:#ff7a59}
.paper.style-sunset::before{content:"";position:absolute;right:20px;bottom:34px;width:46px;height:46px;border-radius:50%;background:var(--second)}
.paper.style-mountain{--accent:#5a7fb0}
.paper.style-mountain{padding-bottom:62px} .paper.style-mountain::before{content:"";position:absolute;left:0;right:0;bottom:0;height:52px;background:var(--accent);clip-path:polygon(0 70%,22% 20%,40% 62%,62% 0,82% 55%,100% 30%,100% 100%,0 100%)} .paper.style-mountain .link{position:absolute;z-index:1;left:18px;right:18px;bottom:6px;color:var(--ink);opacity:1}
.paper.style-night{--accent:#5b4bd6}
.paper.style-night{background:radial-gradient(circle at 80% 14%,var(--accent) 4px,transparent 4.5px),radial-gradient(circle at 62% 8%,var(--accent) 1.5px,transparent 2px),radial-gradient(circle at 92% 38%,var(--second) 1.5px,transparent 2px),radial-gradient(circle at 14% 7%,var(--second) 1.5px,transparent 2px),radial-gradient(circle at 68% 74%,var(--accent) 1.5px,transparent 2px),var(--wash)}
.paper.style-confetti{--accent:#ff5d73}
.paper.style-confetti{padding-top:40px} .paper.style-confetti::before{content:"";position:absolute;left:14px;top:9px;width:9px;height:9px;background:var(--accent);box-shadow:28px 6px var(--second),58px -3px var(--second),92px 5px var(--accent),122px -4px var(--second),150px 6px var(--accent)}
`,
};
