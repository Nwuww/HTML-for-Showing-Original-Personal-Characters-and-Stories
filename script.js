/* ============================================================
   档案终端 · 交互逻辑
   说明：本文件无需为新增内容做任何修改。
   所有内容通过 HTML 中 .file-item 的 data-content 与
   #other-contents 内模板 id 的对应关系自动绑定。
   ============================================================ */

// ====== 初始化 ======
// 必须用 DOMContentLoaded 包一层：脚本中存在用 const/let 声明在文件后半部分
// 的变量（DOT_COUNT、parallaxRunning、titleSwap 等），若此处同步执行，
// init 块会在这些变量初始化之前运行，触发「Cannot access before initialization」。
// 包进 DOMContentLoaded 后，当前同步脚本执行完毕、变量全部初始化，
// 再进入微任务触发 init，可安全引用文件内任意变量与函数。
const drawerLayout = matchMedia('(orientation: portrait)');
const phoneLandscape = matchMedia('(orientation: landscape) and (max-height: 500px), (orientation: landscape) and (max-width: 640px), (orientation: landscape) and (pointer: coarse) and (max-width: 1100px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const staticView = matchMedia('(prefers-reduced-motion: reduce), (pointer: coarse), (orientation: portrait), (max-width: 640px), (max-height: 500px)');

document.addEventListener('DOMContentLoaded', function () {
    initParallaxEffect();
    function refreshEffects() {
        document.getElementById('lightDotsContainer').replaceChildren();
        if (!staticView.matches) initLightDots();
    }
    refreshEffects();
    staticView.addEventListener('change', refreshEffects);
    initDrawer();
    initLandscapeReader();
    const toggle = document.querySelector('.credit-toggle');
    const credit = document.getElementById('credit');
    toggle.addEventListener('click', () => {
        const collapsed = credit.classList.toggle('credit-collapsed');
        toggle.setAttribute('aria-expanded', String(!collapsed));
    });
    initScrollbarFade();

    const homeItem = document.querySelector('#directory-scrollbar .file-item[data-content="manual"]') ||
        document.querySelector('#directory-scrollbar .file-item');
    if (homeItem) selectFile(homeItem);
});

// ====== 目录 ======
// 同步目录的展示、键盘访问和读屏状态，不改变下一级已选的展开状态。
function setFolderOpen(element, list, open) {
    element.parentElement.classList.toggle('is-open', open);
    list.classList.toggle('expanded', open);
    list.inert = !open;
    element.setAttribute('aria-expanded', String(open));
}

function toggleFolder(element) {
    const list = element.parentElement.querySelector(':scope > .subfolders');
    if (!list) return;
    element.closest('.folder-tree')?.classList.add('has-motion');
    setFolderOpen(element, list, !list.classList.contains('expanded'));
}

/* ============================================================
   标题切换动画（从右向左 · 锚点右中 + 阶段二左移）
   几何：
     矩形 position:absolute、top:0、left:0、width:W1、height:100%
     （W1 = 目标标题文字渲染宽度，动态测量；height 撑满标题行，与原实现一致）。
     transform-origin: right center（锚点 1, 0.5）。

   阶段一（0~250ms，QuadOut）：scaleX 从 0 → 1。
     锚点在右中：scale 时左边缘向右伸长，右边缘固定不动，
     矩形从「左边缘处 0 宽」伸长到「右边缘 = 标题右边缘」，恰好覆盖整段标题。
   切换点（250ms）：矩形已完全覆盖标题，此刻才把标题文字换成目标文件名。
   阶段二（250~500ms，QuadOut）：矩形一边向左位移、一边向右收缩，
     让左边缘与右边缘同时向左移动，且右边缘始终落在标题右边缘的左侧。
     即矩形在变短的同时整体左移，直到右边缘到达标题左边缘、宽度缩为 0。
   全程用 transform（scaleX + translateX），不改变 layout，也不动 top/left。

   时序（保留旧标题 250ms 再切换）：
     0~250ms   : 标题文字仍是「上一次的文件名」，白色矩形拉伸覆盖它；
     250ms     : 矩形完全覆盖瞬间，才把标题文字换成目标文件名；
     250~500ms : 矩形在收缩的同时整体左移，目标标题随之逐字露出；
     500ms     : 内容体 .fi-locked → .fi-released，元素滚动入场；
     300ms 起  : 副标题从右侧 14px 处滑入并淡显。

   连续点击：cancelAnimationFrame 中断旧动画，立即开新轮，旧矩形直接移除。
   本动画不修改文件内容区；内容区在动画启动前就已换好，只是被 .fi-locked 锁住。
   ============================================================ */

// 正在进行的标题切换动画状态，用于连续点击时强制中断
let titleSwap = {
    rafId: 0,
    timers: [],
    curtains: [],
    finishGuard: 0,
    bodyEl: null,
    // 当前已选中项的 data-content，用于同一项重复点击判断
    currentContentId: '',
};

// 动画时序常量（单位 ms）
const SWAP_GROW_MS = 250;   // 阶段一：scaleX 0 → 1（拉伸覆盖）
const SWAP_SHRINK_MS = 250; // 阶段二：translateX + scaleX 同步归位
const SUB_IN_DELAY = 250;   // 副标题开始滑入的时刻（与阶段二同步）
const TITLE_ANIM_TOTAL = SWAP_GROW_MS + SWAP_SHRINK_MS; // 0.5s

// QuadOut 缓动：t 从 0 → 1
function easeOutQuad(t) {
    return t * (2 - t);
}

// 用即时布局测量文本宽度（px），与标题样式保持一致
function measureTextWidth(text, styles) {
    const probe = document.createElement('span');
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.whiteSpace = 'nowrap';
    probe.style.fontSize = styles.fontSize;
    probe.style.fontWeight = styles.fontWeight;
    probe.style.letterSpacing = styles.letterSpacing;
    probe.style.fontFamily = styles.fontFamily;
    document.body.appendChild(probe);
    probe.textContent = text;
    const w = probe.getBoundingClientRect().width;
    document.body.removeChild(probe);
    return w;
}

// 清理本轮动画残留，为下一轮腾出状态
function killTitleSwap() {
    if (titleSwap.rafId) {
        cancelAnimationFrame(titleSwap.rafId);
        titleSwap.rafId = 0;
    }
    titleSwap.timers.forEach(t => clearTimeout(t));
    titleSwap.timers = [];
    titleSwap.curtains.forEach(c => c.parentNode && c.parentNode.removeChild(c));
    titleSwap.curtains = [];
    titleSwap.finishGuard++;
}

function selectFile(element) {
    const contentId = element.getAttribute('data-content');
    const subtitle = element.getAttribute('data-subtitle') || '状态：暂无内容';

    // ① 重复点击当前已选中项：不重放标题动画，直接 return
    if (titleSwap.currentContentId === contentId &&
        document.querySelector('.file-item.active') === element) {
        return;
    }

    document.querySelectorAll('#directory-scrollbar .file-item.active').forEach(i => i.classList.remove('active'));
    document.querySelectorAll('#directory-scrollbar .folder-toggle.active').forEach(i => i.classList.remove('active'));

    element.classList.add('active');
    const parentFolder = element.closest('.folder-item')?.querySelector('.folder-toggle');
    if (parentFolder) parentFolder.classList.add('active');

    const format = element.getAttribute('data-format') || 'default';

    const contentBody = document.getElementById('main-content');
    const contentHeader = document.querySelector('.content-area .content-header');
    if (!contentBody || !contentHeader) return;

    // 取目标文件的「当前可见标题文字」宽度 w1Now：即此刻顶部文件名字体标题的渲染宽度。
    // 规则：若目标文件名比当前标题短，则动画仍用当前标题的 W1（宽矩形），保证整段旧标题
    // 都被白色矩形盖住，避免「矩形还没铺满旧标题就已开始收缩」导致文字露馅。
    // 文件名纯文本（用于宽度测量、兜底显示）
    let fileName = (element?.textContent || '未知').trim();
    // 若目录项标题内含 <ascii-glitch>，记录一份「干净的标签 HTML」，
    // 以便内容区标题挂载一个全新实例，呈现实时乱码而非某一帧截图
    let titleHTML = '';
    const srcGlitch = element.querySelector('ascii-glitch');
    if (srcGlitch) {
        const gText = (srcGlitch._originalText || srcGlitch.textContent || '').trim();
        const gAttrs = [];
        ['min', 'max', 'chars', 'mode'].forEach(function (a) {
            const v = srcGlitch.getAttribute(a);
            if (v !== null) gAttrs.push(a + '="' + escapeHtml(v).replace(/"/g, "&quot;") + '"');
        });
        if (gText) fileName = gText;
        titleHTML = '<ascii-glitch' + (gAttrs.length ? ' ' + gAttrs.join(' ') : '') + '>' + escapeHtml(gText) + '</ascii-glitch>';
    }
    const titleEl = contentHeader.querySelector('.content-title');
    if (reducedMotion.matches) {
        killTitleSwap();
        titleSwap.bodyEl = contentBody;
        titleSwap.currentContentId = contentId;
        titleEl.textContent = fileName;
        const sub = contentHeader.querySelector('.content-subtitle');
        sub.textContent = subtitle;
        sub.classList.add('swap-sub-in');
        doSwapContent(contentBody, contentId, format);
        finishTitleAnimation(titleSwap.finishGuard);
        return;
    }
    const cs = titleEl ? window.getComputedStyle(titleEl) : null;
    const w1Now = cs
        ? Math.max(1, Math.ceil(measureTextWidth(titleEl.textContent.trim(), {
            fontSize: cs.fontSize,
            fontWeight: cs.fontWeight,
            letterSpacing: cs.letterSpacing,
            fontFamily: cs.fontFamily,
        })))
        : 1;
    const w1Next = cs
        ? Math.max(1, Math.ceil(measureTextWidth(fileName, {
            fontSize: cs.fontSize,
            fontWeight: cs.fontWeight,
            letterSpacing: cs.letterSpacing,
            fontFamily: cs.fontFamily,
        })))
        : 1;
    // 取二者较大者作为动画矩形宽度，保证旧标题一定被完全遮挡
    const w1 = Math.max(w1Now, w1Next);

    // 记录当前项，供同一项重复点击判断
    titleSwap.currentContentId = contentId;
    titleSwap.bodyEl = contentBody;

    // 若上一次动画尚未结束，先强制收尾（保留已显示内容，只清矩形与定时器）
    if (titleSwap.rafId || titleSwap.timers.length) {
        killTitleSwap();
    }

    // 本轮令牌：在启动淡出前就自增，让后续回调能据此判断自己是否仍有效
    // （连续快速点击时，旧回调会因令牌不匹配而直接退出，不会覆盖新一轮）
    const guardToken = ++titleSwap.finishGuard;

    // ===== ① 先淡出当前内容（0.2s），期间画面保持当前文件内容 =====
    // 关键点：此时 body 仍是 .fi-released，innerHTML 未被替换，
    // 所以用户看到的是「当前文件内容从 opacity:1 渐变到 0」，无闪烁。
    // 0.2s 后才替换内容、启动标题动画、标题动画结束后切回 .fi-released 逐元素淡入。
    // 副标题同样先淡出，0.25s 后才写入目标文字并淡入。
    const subtitleEl = contentHeader.querySelector('.content-subtitle');
    if (subtitleEl) {
        subtitleEl.classList.remove('swap-sub-in');
    }

    contentBody.classList.remove('fi-released');
    contentBody.classList.add('fi-locked');

    // ===== ② 0.2s 淡出结束后，替换内容并启动标题动画 =====
    const swapTimer = setTimeout(() => {
        if (guardToken !== titleSwap.finishGuard) return;


        doSwapContent(contentBody, contentId, format);
        runTitleSwap(contentHeader, subtitle, fileName, w1, titleHTML);
    }, 200);
    titleSwap.timers.push(swapTimer);
}

function runTitleSwap(contentHeader, subtitle, fileName, w1, titleHTML) {
    const titleEl = contentHeader.querySelector('.content-title');
    const subtitleEl = contentHeader.querySelector('.content-subtitle');
    if (!titleEl) return;

    const myToken = titleSwap.finishGuard;

    // ---- 创建白色矩形：width=W1、left:0、top:0、height:100% ----
    const rect = document.createElement('span');
    rect.className = 'swap-curtain';
    rect.style.width = w1 + 'px';
    rect.style.transform = 'translateX(0) scaleX(0)';
    titleEl.appendChild(rect);
    titleSwap.curtains.push(rect);

    titleEl.classList.add('swap-animating');

    const startTime = performance.now();

    // ---- 阶段一：0 ~ SWAP_GROW_MS，scaleX 从 0 → 1 ----
    function stepGrow(now) {
        if (myToken !== titleSwap.finishGuard) return;

        const t = Math.min(1, (now - startTime) / SWAP_GROW_MS);
        const eased = easeOutQuad(t);
        rect.style.transform = `translateX(0) scaleX(${eased})`;

        if (t < 1) {
            titleSwap.rafId = requestAnimationFrame(stepGrow);
            return;
        }

        // 阶段一结束：矩形已完全覆盖标题（宽 W1），此刻才把标题换成目标的
        // 若目录项标题带 <ascii-glitch>，则注入标签 HTML；元素挂载后自定义元素
        // 自动 connectedCallback，内容区标题即获得与目录树一致的实时乱码效果
        Array.from(titleEl.childNodes).forEach(function (n) { if (n !== rect) titleEl.removeChild(n); });
        if (titleHTML) {
            const holder = document.createElement('span');
            holder.innerHTML = titleHTML;
            while (holder.firstChild) titleEl.insertBefore(holder.firstChild, rect);
        } else {
            titleEl.insertBefore(document.createTextNode(fileName), rect);
        }

        // ---- 阶段二：SWAP_SHRINK_MS ----
        // translateX = -w1 * eased  → 矩形整体左移
        // scaleX    = 1 - eased     → 矩形同步收缩
        // 右边缘恒为 W1*(1-eased)，从标题右边缘移到左边缘
        const t2 = performance.now();

        function stepShrink(now2) {
            if (myToken !== titleSwap.finishGuard) return;

            const t = Math.min(1, (now2 - t2) / SWAP_SHRINK_MS);
            const eased = easeOutQuad(t);
            rect.style.transform =
                `translateX(${(-w1 * eased).toFixed(2)}px) scaleX(${(1 - eased).toFixed(4)})`;

            if (t < 1) {
                titleSwap.rafId = requestAnimationFrame(stepShrink);
                return;
            }

            rect.parentNode && rect.parentNode.removeChild(rect);
            titleSwap.curtains = titleSwap.curtains.filter(c => c !== rect);
            titleSwap.rafId = 0;
            titleEl.classList.remove('swap-animating');
            finishTitleAnimation(myToken);
        }

        titleSwap.rafId = requestAnimationFrame(stepShrink);
    }

    titleSwap.rafId = requestAnimationFrame(stepGrow);

    // ---- 副标题：0.25s 后把文字换成目标的，再淡入 + 向左滑入 16px，历时 0.25s ----
    subtitleEl.classList.remove('swap-sub-in');
    const subTimer = setTimeout(() => {
        if (myToken !== titleSwap.finishGuard) return;
        subtitleEl.textContent = subtitle;
        subtitleEl.classList.add('swap-sub-in');
    }, SUB_IN_DELAY);
    titleSwap.timers.push(subTimer);

    // ---- 整体兜底：超时强制收尾，避免 RAF 异常导致内容区永远锁住 ----
    const guardTimer = setTimeout(() => {
        if (myToken !== titleSwap.finishGuard) return;
        finishTitleAnimation(myToken);
    }, TITLE_ANIM_TOTAL + 60);
    titleSwap.timers.push(guardTimer);
}

// 收尾：让内容体内元素滚动入场（LOG 行此时才被触发）
function finishTitleAnimation(token) {
    if (token !== titleSwap.finishGuard) return;

    const body = titleSwap.bodyEl;
    if (body) {
        body.classList.remove('fi-locked');
        body.classList.add('fi-released');


        // 【改】整体进场：不再逐元素 flushFI。
        // 下一帧给容器加 .entered，由 CSS 完成 opacity + transform 过渡。
        // 用 rAF 是为了让 .fi-released 的同步样式先落盘，避免过渡被吞。
        requestAnimationFrame(function () {
            if (token !== titleSwap.finishGuard) return;
            const inner = body.querySelector('.content-body');
            if (inner) inner.classList.add('entered');
        });
    }
    titleSwap.timers = titleSwap.timers.filter(t => t !== null);
}

// 真正执行内容替换（新内容会立即写入，但处于锁定态，用户看不到）
function doSwapContent(contentBody, contentId, format) {
    const template = document.getElementById(`${contentId}-content`);

    contentBody.classList.toggle('has-log', !!template?.querySelector('.log-container'));
    if (template) {
        const clone = template.cloneNode(true);
        clone.style.display = '';
        clone.removeAttribute('id');

        if (format === 'md') {
            renderMd(clone);
        } else if (format === 'log') {
            renderLog(clone);
        } else if (clone.querySelector('.log-container .log-line')) {
            // 【修复】目录项未写 data-format="log" 时，只要内容里含日志行，
            // 也补跑一遍 renderLog，为其分配 log-bg-0 / log-bg-1 交替底色。
            renderLog(clone);
        }

        contentBody.innerHTML = '';

        // 包一层 .content-body 容器：整体淡入的承载元素。
        // 好处：进场动画只作用于这一层（1 个元素），不再给每个 p / li /
        // log-line 单独挂 IntersectionObserver，也不再拆字符成 <span>，
        // 长文件首屏不再因批量回调 + 逐字符 reflow 而卡顿。
        const wrap = document.createElement('div');
        wrap.className = 'content-body';
        wrap.appendChild(clone);
        // 横屏手机把版权放在正文末尾，不占用固定阅读高度。
        const note = document.createElement('p');
        note.className = 'end-credit';
        note.textContent = document.getElementById('credit').textContent;
        wrap.appendChild(note);
        contentBody.appendChild(wrap);
    } else {
        // 未找到模板时同样包一层，保证进场动画一致
        contentBody.innerHTML = `
            <div class="content-body">
                <div class="content-section">
                    <h2 class="section-title">[ 未寻找到文件 ]</h2>
                    <p>未找到与 <code>data-content="${escapeHtml(String(contentId))}"</code> 对应的模板。</p>
                    <p>请检查：</p>
                    <ol class="manual-list">
                        <li>隐藏模板区中是否存在 <code>id="${escapeHtml(String(contentId))}-content"</code> 的元素</li>
                        <li><code>data-content</code> 是否与模板 id 前缀完全一致（区分大小写）</li>
                        <li>模板是否写在 <code>#other-contents</code> 内部</li>
                    </ol>
                    <div class="warning-box">新增内容只需在 HTML 与 CSS 中操作，JS 无需修改。</div>
                </div>
            </div>`;
    }

    contentBody.scrollTop = 0;
}

function renderMd(container) {
    const source = container.querySelector('.md-source');
    const preview = container.querySelector('.md-preview');
    if (!source || !preview) return;

    const raw = source.textContent;
    const lines = raw.split('\n');
    let html = '';
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (trimmed.startsWith('```')) {
            let buf = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith('```')) {
                buf.push(lines[i]);
                i++;
            }
            i++;
            html += `<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>\n`;
            continue;
        }

        if (trimmed.startsWith('|') && trimmed.endsWith('|') && i + 1 < lines.length) {
            const nextTrimmed = lines[i + 1].trim();
            if (/^\|[\s\-:|]+\|$/.test(nextTrimmed)) {
                const headCells = splitTableRow(trimmed);
                let tableHtml = '<table><thead><tr>' + headCells.map(c => `<th>${inlineMd(c)}</th>`).join('') + '</tr></thead><tbody>';
                i += 2;
                while (i < lines.length) {
                    const tLine = lines[i].trim();
                    if (!(tLine.startsWith('|') && tLine.endsWith('|'))) break;
                    const cells = splitTableRow(tLine);
                    tableHtml += '<tr>' + cells.map(c => `<td>${inlineMd(c)}</td>`).join('') + '</tr>\n';
                    i++;
                }
                tableHtml += '</tbody></table>\n';
                html += tableHtml;
                continue;
            }
        }

        if (/^[-*_]{3,}$/.test(trimmed)) {
            html += '<hr>\n';
            i++;
            continue;
        }

        const hMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
        if (hMatch) {
            html += `<h${hMatch[1].length}>${inlineMd(hMatch[2])}</h${hMatch[1].length}>\n`;
            i++;
            continue;
        }

        if (trimmed.startsWith('> ')) {
            html += `<blockquote>${inlineMd(trimmed.slice(2))}</blockquote>\n`;
            i++;
            continue;
        }

        const liMatch = trimmed.match(/^[-*+]\s+(.*)/);
        if (liMatch) {
            html += `<ul><li>${inlineMd(liMatch[1])}</li></ul>\n`;
            i++;
            continue;
        }

        if (trimmed === '') {
            html += '\n';
            i++;
            continue;
        }

        html += `<p>${inlineMd(trimmed)}</p>\n`;
        i++;
    }

    html = html.replace(/<\/ul>\n<ul>/g, '');
    preview.innerHTML = html;
}

function splitTableRow(raw) {
    const inner = raw.replace(/^\|/, '').replace(/\|$/, '');
    return inner.split('|').map(c => c.trim());
}

function inlineMd(text) {
    return escapeHtml(text)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/__(.+?)__/g, '<strong>$1</strong>')
        .replace(/_(.+?)_/g, '<em>$1</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ====== LOG 渲染 ======
function renderLog(container) {
    let lastSpeaker = null;
    let bgToggle = 0;
    for (const line of container.querySelectorAll('.log-container > :is(.log-line, .log-sys)')) {
        const speaker = line.dataset.speaker || '';
        if (line.classList.contains('log-sys') || line.classList.contains('log-system')) {
            lastSpeaker = null;
            continue;
        }
        if (speaker === '系统') {
            line.classList.add('log-system');
            if (!line.querySelector('.log-system-text')) {
                const text = document.createElement('span');
                text.className = 'log-system-text';
                text.append(...line.childNodes);
                line.append(text);
            }
            lastSpeaker = null;
            continue;
        }
        // 部分章节已写好发言人与台词，其他章节保留原始行内样式和节点。
        if (!line.querySelector('.log-speaker')) {
            const name = document.createElement('span');
            name.className = 'log-speaker';
            name.textContent = speaker;
            const text = document.createElement('span');
            text.className = 'log-text';
            text.append(...line.childNodes);
            line.append(name, text);
        }
        if (!speaker.replace(/\u200b/g, '').trim()) line.classList.add('log-anonymous');
        if (speaker !== lastSpeaker) bgToggle = 1 - bgToggle;
        lastSpeaker = speaker;
        line.classList.add('log-bg-' + bgToggle);
    }
}

// ====== 鼠标视差 ======
// 单一状态机：所有倾斜变化（跟随 / 回落 / 接管）都只由下面这一条 RAF 循环
// 写入 transform，mousemove 只负责更新「目标值」，绝不直接写样式。
// 这样鼠标在回落途中再次出现/移动时，画面不会瞬间跳到新位置（闪现），
// 而是从「当前已回落到一半的角度」平滑插值到新的鼠标目标角度。
let mouseX = 0,
    mouseY = 0;          // 当前实际渲染用的归一化坐标（-1 ~ 1）
let targetX = 0,
    targetY = 0;         // 鼠标期望的归一化坐标（输入只改这里）
let parallaxRunning = false;

// ---- 空闲 / 移出窗口「缓慢回落」相关状态 ----
let parallaxIdleTimer = null;   // 静置计时器：超过 IDLE_RESET_MS 无操作则触发回落
let parallaxRafId = 0;          // 视差主循环句柄（跟随与回落共用）
let parallaxMode = 'follow';    // 'follow' = 跟随鼠标；'reset' = 回落回正
const IDLE_RESET_MS = 5000;     // 鼠标静置多久后开始回落（ms）
const FOLLOW_LERP = 0.12;       // 跟随缓动系数：越大跟得越紧
const RESET_LERP = 0.035;       // 回落缓动系数：越小回落越慢、越顺滑
const RESET_EPS = 0.002;        // 判定「已回正」的阈值，低于此值直接归零
const FOLLOW_EPS = 0.0005;      // 判定「已跟上鼠标」的阈值，低于此值休眠循环

// 首次拿到鼠标位置时同步对齐当前值，避免第一次进入时从原点大幅甩过去
let parallaxPrimed = false;

function initParallaxEffect() {
    const container = document.querySelector('.parallax-container');
    if (!container) return;

    const setTargetFromEvent = (e) => {
        targetX = (e.clientX / window.innerWidth - 0.5) * 2;
        targetY = (e.clientY / window.innerHeight - 0.5) * 2;
    };

    const onMove = (e) => {
        if (staticView.matches) return;
        const wasResetting = (parallaxMode === 'reset');
        const fromX = mouseX, fromY = mouseY; // 回落被打断时的实时角度

        setTargetFromEvent(e);

        if (!parallaxPrimed) {
            // 第一次进入：直接对齐，不做长距离补间
            parallaxPrimed = true;
            mouseX = targetX;
            mouseY = targetY;
            applyParallax();
        } else if (wasResetting) {
            // 【关键】回落途中被打断：保留当前已回落到的角度作为起点，
            // 切换回 follow 模式，由主循环逐帧插值到新目标，不再 cancel 后
            // 让 mousemove 直接写 transform，从而消除闪现/跳变。
            mouseX = fromX;
            mouseY = fromY;
        }

        parallaxMode = 'follow';
        ensureParallaxLoop();
        scheduleIdleReset();
    };

    document.addEventListener('mousemove', onMove);

    // 鼠标移出文档 / 窗口失焦：平滑回落（目标归零，由循环缓动过去）
    document.addEventListener('mouseleave', startParallaxReset);
    window.addEventListener('blur', startParallaxReset);
}

// 计划一次「静置后回落」
function scheduleIdleReset() {
    if (parallaxIdleTimer) clearTimeout(parallaxIdleTimer);
    parallaxIdleTimer = setTimeout(() => {
        parallaxIdleTimer = null;
        startParallaxReset();
    }, IDLE_RESET_MS);
}

// 启动回落：只把目标改为原点、模式切为 reset，不中断循环。
// 若此刻正在跟随，画面会从当前角度顺势缓慢回正，无跳变。
function startParallaxReset() {
    if (parallaxIdleTimer) {
        clearTimeout(parallaxIdleTimer);
        parallaxIdleTimer = null;
    }
    targetX = 0;
    targetY = 0;
    parallaxMode = 'reset';
    ensureParallaxLoop();
}

// 确保主循环在跑（已在跑则直接复用，绝不重复起 RAF）
function ensureParallaxLoop() {
    if (parallaxRafId) return;
    parallaxRafId = requestAnimationFrame(parallaxLoop);
}

// 视差主循环：唯一的 transform 写入点
function parallaxLoop() {
    const mode = parallaxMode;
    const lerp = (mode === 'reset') ? RESET_LERP : FOLLOW_LERP;

    mouseX += (targetX - mouseX) * lerp;
    mouseY += (targetY - mouseY) * lerp;

    if (mode === 'reset') {
        // 回落：足够接近原点时归零收尾，避免无限逼近
        if (Math.abs(mouseX) < RESET_EPS && Math.abs(mouseY) < RESET_EPS) {
            mouseX = 0;
            mouseY = 0;
            applyParallax();
            parallaxRafId = 0;
            return;                      // 鼠标在窗口内但静止：停循环，等下次移动
        }
    } else {
        // 跟随：已贴近鼠标目标即可休眠，省掉空转
        if (Math.abs(targetX - mouseX) < FOLLOW_EPS &&
            Math.abs(targetY - mouseY) < FOLLOW_EPS) {
            mouseX = targetX;
            mouseY = targetY;
            applyParallax();
            parallaxRafId = 0;
            return;
        }
    }

    applyParallax();
    parallaxRafId = requestAnimationFrame(parallaxLoop);
}

// 统一写入容器倾斜 + 背景网格位移 / 背景位置
function applyParallax() {
    updateParallax();

}

function updateParallax() {
    const container = document.querySelector('.parallax-container');
    const grid = document.getElementById('backgroundGrid');
    if (container) {
        container.style.transform =
            `rotateY(${mouseX * 4}deg) rotateX(${-mouseY * 4}deg)`;
    }
    if (grid) {
        grid.style.transform =
            `translate(${-176 - mouseX * 150}px, ${-176 - mouseY * 150}px)`;
    }
}

// ====== 背景视差 ======
const DOT_COUNT = 26;

function initLightDots() {
    const container = document.getElementById('lightDotsContainer');
    if (!container) return;

    for (let i = 0; i < DOT_COUNT; i++) {
        const dot = document.createElement('div');
        dot.className = 'light-dot';
        const size = 1 + Math.random() * 2.4;
        const x = Math.random() * 100;
        const duration = 9 + Math.random() * 15;
        const delay = Math.random() * 14;
        const opacity = 0.25 + Math.random() * 0.55;

        dot.style.left = x + '%';
        dot.style.width = size + 'px';
        dot.style.height = size + 'px';
        dot.style.bottom = '-20px';
        dot.style.animation =
            `lightRise ${duration}s ${delay}s linear infinite`;
        dot.style.setProperty('--rise-opacity', opacity);

        container.appendChild(dot);
    }

    if (!document.getElementById('light-dots-keyframes')) {
        const style = document.createElement('style');
        style.id = 'light-dots-keyframes';
        style.textContent = `
            @keyframes lightRise {
                0%   { transform: translateY(0) scale(1); opacity: 0; }
                10%  { opacity: var(--rise-opacity); }
                85%  { opacity: var(--rise-opacity); }
                100% { transform: translateY(-110vh) scale(0.4); opacity: 0; }
            }`;
        document.head.appendChild(style);
    }
}

// ====== 滚动条淡出 ======
function initScrollbarFade() {
    const targets = [
        document.querySelector('.folder-tree'),
        document.getElementById('main-content')
    ].filter(Boolean);

    targets.forEach(el => {
        let timer = null;
        el.addEventListener('scroll', () => {
            el.classList.remove('fade-scrollbar');
            clearTimeout(timer);
            timer = setTimeout(() => {
                el.classList.add('fade-scrollbar');
            }, 900);
        }, { passive: true });
        timer = setTimeout(() => el.classList.add('fade-scrollbar'), 1200);
    });
}

class AsciiGlitch extends HTMLElement {
    static get observedAttributes() {
        return ['min', 'max', 'chars', 'mode'];
    }

    constructor() {
        super();
        this._timers = new Set();
        this._pool = this._buildPool();
    }

    _buildPool() {
        const str = this.getAttribute('chars');
        if (str) return [...str];
        const arr = [];
        for (let i = 33; i <= 126; i++) arr.push(String.fromCharCode(i));
        return arr;
    }

    _randChar() {
        return this._pool[(Math.random() * this._pool.length) | 0];
    }

    _delay() {
        const min = +(this.getAttribute('min') || 90);
        const max = +(this.getAttribute('max') || 220);
        return min + Math.random() * (max - min);
    }

    _glitchChance() {
        return this.getAttribute('mode') === 'hard' ? 0.22 : 0.07;
    }

    connectedCallback() {
        if (this.closest('#other-contents')) return;
        this._originalText ??= this.textContent;
        this._visible = !glitchObserver;
        glitchObserver?.observe(this);
        this.refresh();
    }

    disconnectedCallback() {
        glitchObserver?.unobserve(this);
        this.stop();
    }

    stop() {
        this._timers.forEach(clearTimeout);
        this._timers.clear();
        this.textContent = this._originalText ?? this.textContent;
    }

    refresh() {
        this.stop();
        if (!this._visible || reducedMotion.matches || document.hidden) return;
        this.textContent = '';
        for (const ch of this._originalText) {
            const span = document.createElement('span');
            span.textContent = ch;
            this.appendChild(span);
            if (ch !== ' ') this._loop(span);
        }
    }

    attributeChangedCallback(name) {
        if (name === 'chars') this._pool = this._buildPool();
    }

    _loop(span) {
        span.textContent = this._randChar();
        if (Math.random() < this._glitchChance()) {
            const hard = this.getAttribute('mode') === 'hard';
            span.className = hard && Math.random() < 0.5 ? 'tear' : 'flick';
            span.onanimationend = () => { span.className = ''; };
        }
        const timer = setTimeout(() => {
            this._timers.delete(timer);
            this._loop(span);
        }, Math.max(32, this._delay() || 90));
        this._timers.add(timer);
    }
}

const glitchObserver = window.IntersectionObserver && new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
        if (!target.isConnected || target._visible === isIntersecting) continue;
        target._visible = isIntersecting;
        target.refresh();
    }
});
function refreshGlitches() {
    document.querySelectorAll('ascii-glitch').forEach(el => {
        if (el._visible) el.refresh();
    });
}
document.addEventListener('visibilitychange', refreshGlitches);
reducedMotion.addEventListener('change', refreshGlitches);
customElements.define('ascii-glitch', AsciiGlitch);

function initDrawer() {
    const frame = document.querySelector('.windows-container');
    const content = frame.querySelector('.content-window');
    const directory = frame.querySelector('.directory-window');
    const firstFolder = directory.querySelector('.folder-toggle');
    directory.querySelectorAll('.folder-toggle, .file-item').forEach(item => {
        if (!item.matches('button, a[href]')) {
            item.tabIndex = 0;
            item.setAttribute('role', 'button');
        }
        if (item.matches('.folder-toggle')) {
            const list = item.parentElement.querySelector(':scope > .subfolders');
            if (!list) return;
            setFolderOpen(item, list, item === firstFolder || list.classList.contains('expanded'));
            // 常规目录逐行间隔 23ms，长目录把所有延迟限制在 140ms 内。
            const last = list.children.length - 1;
            const step = Math.min(23, 140 / Math.max(1, last));
            Array.from(list.children).forEach((row, index) => {
                row.style.setProperty('--enter-delay', Math.round(index * step) + 'ms');
                row.style.setProperty('--exit-delay', Math.round((last - index) * step) + 'ms');
            });
        }
    });
    directory.addEventListener('keydown', event => {
        if (!event.target.matches('[role="button"]:not(button, a[href])')) return;
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            event.target.click();
        }
    });
    const button = document.createElement('button');
    button.className = 'nav-fab-top';
    button.type = 'button';
    button.textContent = '☰ 目录';
    button.setAttribute('aria-controls', 'directory-scrollbar');
    document.body.append(button);
    const shade = document.createElement('div');
    shade.className = 'nav-scrim';
    frame.append(shade);

    let open = false;
    function show(next) {
        open = drawerLayout.matches && next;
        frame.classList.toggle('nav-open', open);
        directory.inert = drawerLayout.matches && !open;
        content.inert = open;
        button.setAttribute('aria-expanded', String(open));
    }
    show(false);
    drawerLayout.addEventListener('change', () => show(false));
    button.onclick = () => show(!open);
    shade.onclick = () => show(false);
    content.querySelector('.content-header').addEventListener('click', () => show(true));
    directory.addEventListener('click', event => {
        if (open && event.target.closest('.file-item')) {
            show(false);
            button.focus({ preventScroll: true });
        }
    });
    document.addEventListener('keydown', event => {
        if (open && event.key === 'Escape') {
            show(false);
            button.focus();
        }
    });

    let start;
    document.addEventListener('touchstart', event => {
        const point = event.touches[0];
        start = drawerLayout.matches && (window.visualViewport?.scale ?? 1) <= 1.01 && event.touches.length === 1 &&
            (open || point.clientX <= 30) ? point : null;
    }, { passive: true });
    document.addEventListener('touchcancel', () => { start = null; });
    document.addEventListener('touchend', event => {
        if (!start || event.touches.length || window.visualViewport?.scale > 1.01) return;
        const point = event.changedTouches[0];
        const dx = point.clientX - start.clientX;
        const dy = point.clientY - start.clientY;
        start = null;
        if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.5)) show(dx > 0);
    }, { passive: true });
}

// 手机横屏：仅切换网页内的阅读布局，保留系统缩放和浏览器导航。
function initLandscapeReader() {
    const root = document.documentElement;
    const reader = document.getElementById('main-content');
    const button = document.querySelector('.reading-toggle');
    const hint = document.querySelector('.reading-hint');
    let hintTimer;
    let press;
    let explained = false;

    function showReadingOnly(enabled) {
        if (enabled === root.classList.contains('reading-only')) return;
        // 改宽度会让前文重新换行，以视口上部的台词或段落为锚点。
        const before = reader.getBoundingClientRect();
        const distance = Math.min(32, before.height / 3);
        const rowAt = y => document.elementFromPoint(before.left + before.width / 2, y)
            ?.closest('.log-line, .log-sys, p, li, tr, .info-item, pre, h2, h3');
        const y = before.top + distance;
        const row = rowAt(y) || rowAt(y + 3);
        const anchor = reader.contains(row) ? row : null;
        const box = anchor?.getBoundingClientRect();
        // 同一条台词可能从三行变成两行，按段内比例定位，避免切换时落到下一条。
        const fraction = box?.height ? (y - box.top) / box.height : 0;
        const top = reader.scrollTop;
        const range = reader.scrollHeight - reader.clientHeight;

        root.classList.toggle('reading-only', enabled);
        button.setAttribute('aria-pressed', String(enabled));
        if (top < 2) reader.scrollTop = 0;
        else if (range - top < 2) reader.scrollTop = reader.scrollHeight;
        else if (anchor) {
            const next = anchor.getBoundingClientRect();
            const newTop = next.top - reader.getBoundingClientRect().top;
            reader.scrollTop += newTop + fraction * next.height - distance;
        } else {
            reader.scrollTop = top / range * (reader.scrollHeight - reader.clientHeight);
        }
        clearTimeout(hintTimer);
        hint.hidden = true;
        if (enabled && !explained) {
            explained = true;
            hint.hidden = false;
            hintTimer = setTimeout(() => { hint.hidden = true; }, 1800);
        }
    }

    function toggle() {
        if (phoneLandscape.matches) showReadingOnly(!root.classList.contains('reading-only'));
    }
    button.addEventListener('click', () => {
        toggle();
        reader.focus({ preventScroll: true });
    });
    reader.addEventListener('pointerdown', event => {
        press = phoneLandscape.matches && event.isPrimary && event.button === 0
            ? { x: event.clientX, y: event.clientY, time: event.timeStamp, top: reader.scrollTop }
            : null;
    }, { passive: true });
    reader.addEventListener('pointercancel', () => { press = null; });
    reader.addEventListener('click', event => {
        const start = press;
        press = null;
        if (!start || event.defaultPrevented || event.detail > 1 ||
            event.timeStamp - start.time > 400 || Math.abs(reader.scrollTop - start.top) > 3 ||
            Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10 ||
            window.visualViewport?.scale > 1.01 || !window.getSelection()?.isCollapsed ||
            event.target.closest('a,button,input,select,textarea,summary,video,audio,[contenteditable],[role="button"]')) return;
        toggle();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && root.classList.contains('reading-only')) {
            showReadingOnly(false);
            button.focus({ preventScroll: true });
        }
    });
    phoneLandscape.addEventListener('change', () => {
        press = null;
        showReadingOnly(false);
    });
}
