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
document.addEventListener('DOMContentLoaded', function () {
    const firstFolder = document.querySelector('.folder-toggle');
    if (firstFolder) toggleFolder(firstFolder);

    initParallaxEffect();
    initLightDots();
    initScrollbarFade();
    initBackgroundParallax();
    initFI();

    const homeItem = document.querySelector('.file-item[data-content="manual"]');
    if (homeItem) selectFile(homeItem);
});

// ====== 目录 ======
function toggleFolder(element) {
    const folderItem = element.parentElement;
    const subfolders = folderItem.querySelector('.subfolders');
    const arrow = element.querySelector('.folder-arrow');
    if (!subfolders) return;

    const isExpanding = !subfolders.classList.contains('expanded');

    // 无论展开还是收起，先给本层直接子 .file-item 标 --idx
    const directFiles = subfolders.querySelectorAll(':scope > .file-item');
    directFiles.forEach((it, i) => it.style.setProperty('--idx', i));

    if (isExpanding) {
        subfolders.classList.add('expanded');
        if (arrow) arrow.classList.add('expanded');
    } else {
        // 收起：反序 delay 需要 --total，在移除 .expanded 之前标上去
        const total = directFiles.length;
        directFiles.forEach((it, i) => it.style.setProperty('--total', total));
        if (arrow) arrow.classList.remove('expanded');
        subfolders.classList.remove('expanded');
        // 收完清除残留，避免影响下次
        directFiles.forEach(it => {
            it.style.removeProperty('--idx');
            it.style.removeProperty('--total');
        });
    }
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
    titleSwap.finishGuard = 0;
}

function selectFile(element) {
    const contentId = element.getAttribute('data-content');
    const subtitle = element.getAttribute('data-subtitle') || '状态：暂无内容';

    // ① 重复点击当前已选中项：不重放标题动画，直接 return
    if (titleSwap.currentContentId === contentId &&
        document.querySelector('.file-item.active') === element) {
        return;
    }

    document.querySelectorAll('.file-item').forEach(i => i.classList.remove('active'));
    document.querySelectorAll('.folder-toggle').forEach(i => i.classList.remove('active'));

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
            if (v !== null) gAttrs.push(a + '="' + v + '"');
        });
        if (gText) fileName = gText;
        titleHTML = '<ascii-glitch' + (gAttrs.length ? ' ' + gAttrs.join(' ') : '') + '>' + gText + '</ascii-glitch>';
    }
    const titleEl = contentHeader.querySelector('.content-title');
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

        resetFILines(contentBody);
        // 内容即将整体替换，先把旧内容里的故障标签销毁，避免定时器在后台泄漏
        destroyGlitches(contentBody);
        doSwapContent(contentBody, contentId, format);
        prepFI(contentBody);

        // 强制 reflow，让新内容先以 .fi-locked（opacity:0）落盘，再启动标题动画
        void contentBody.offsetWidth;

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
    void subtitleEl.offsetWidth;
    const subTimer = setTimeout(() => {
        if (myToken !== titleSwap.finishGuard) return;
        subtitleEl.textContent = subtitle;
        void subtitleEl.offsetWidth;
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
        void body.offsetWidth;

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
        contentBody.appendChild(wrap);
    } else {
        // 未找到模板时同样包一层，保证进场动画一致
        contentBody.innerHTML = `
            <div class="content-body">
                <div class="content-section">
                    <h2 class="section-title">[ 未寻找到文件 ]</h2>
                    <p>未找到与 <code>data-content="${contentId}"</code> 对应的模板。</p>
                    <p>请检查：</p>
                    <ol class="manual-list">
                        <li>隐藏模板区中是否存在 <code>id="${contentId}-content"</code> 的元素</li>
                        <li><code>data-content</code> 是否与模板 id 前缀完全一致（区分大小写）</li>
                        <li>模板是否写在 <code>#other-contents</code> 内部</li>
                    </ol>
                    <div class="warning-box">新增内容只需在 HTML 与 CSS 中操作，JS 无需修改。</div>
                </div>
            </div>`;
    }

    contentBody.scrollTop = 0;
}

// ====== 内容进场（容器级整体淡入）======
// 旧方案是「逐元素 IntersectionObserver + 逐字符 <span> 拆分」：
//   · 长文件会给几十上百个元素挂观察，回调批量触发卡主线程
//   · wrapFiChars 把整段文本拆成单个 <span class="fi-char">，DOM 节点数
//     爆炸，首屏同步 reflow 极重
//   · flushFI 里对每个元素调 getBoundingClientRect，强制同步布局
//   · root 指向可滚动容器时，交叉判定区被容器高度截断
// 新方案：只在 #main-content 这一层挂一个 IntersectionObserver，
// 内容体整体做 opacity + transform 淡入。滚动过程中内容默认可见，
// 不再逐行等待回调，长文件切换即时呈现。
// FI_SELECTORS / fiIO / flushFI / wrapFiChars 保留为兼容空实现，
// 避免外部引用报错；实际不再被调用。
let fiIO = null;

const FI_SELECTORS = [];

function initFI() {
    // 容器级进场不再需要逐元素观察。
    // 保留一个轻量观察器，仅用于「整块内容体进入视口」时补一次保险：
    // 若因快速滚动或 reduced-motion 导致 entered 没加上，这里兜底显示。
    if (!('IntersectionObserver' in window)) return;

    fiIO = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
            if (e.isIntersecting) {
                const inner = e.target.querySelector('.content-body');
                if (inner) inner.classList.add('entered');
                fiIO.unobserve(e.target);
            }
        });
    }, {
        root: null,
        rootMargin: '80px 0px 80px 0px',
        threshold: 0.01,
    });
}

function prepFI(container) {
    // 清掉旧模板残留的逐元素入场标记，避免旧 .fi-in 被克隆继承
    container.querySelectorAll('.fi-line, .fi-in, .fi-char').forEach(function (el) {
        el.classList.remove('fi-in', 'fi-line');
        el.style.removeProperty('--fi');
    });

    // 新内容默认未进场
    const inner = container.querySelector('.content-body');
    if (inner) inner.classList.remove('entered');

    // 交给观察器兜底（主进场仍由 finishTitleAnimation 触发）
    if (fiIO) fiIO.observe(container);
}

function flushFI() {
    // 容器级方案不再逐元素判定，空实现保留接口
}

// 换内容前清理上一轮的入场标记，保证新内容从「未入场」状态开始，
// 否则旧 .fi-in 会被克隆节点继承，导致新内容无法重新淡入
function resetFILines(container) {
    container.querySelectorAll('.fi-line, .fi-in, .fi-char').forEach(function (el) {
        el.classList.remove('fi-in', 'fi-line');
        el.style.removeProperty('--fi');
    });
    const inner = container.querySelector('.content-body');
    if (inner) inner.classList.remove('entered');
}

// 旧版逐字符拆分：DOM 节点爆炸是长文件首屏卡顿的主因，现已弃用。
// 保留空函数避免外部引用报错。
function wrapFiChars() {}

// ====== MD 渲染 ======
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
    return text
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
    const lines = container.querySelectorAll('.log-line');
    let lastSpeaker = null;
    let bgToggle = 0;

    lines.forEach(line => {
        const speaker = line.getAttribute('data-speaker') || '';

        if (speaker === '系统') {
            line.classList.add('log-system');
            if (!line.querySelector('.log-system-text')) {
                line.innerHTML = `<span class="log-system-text">${line.innerHTML}</span>`;
            }
            return;
        }

        // 【修复】遇到 .log-sys 分隔行（或 data-speaker="系统"）时，系统行自身不交替，
        // 也不占用交替节拍：清空 lastSpeaker，使分隔行之后的首条对白必定换色，
        // 避免同一说话人跨分隔行时颜色被并成一片。
        if (line.classList.contains('log-sys') || line.classList.contains('log-system')) {
            lastSpeaker = null;
            return;
        }

        if (!line.querySelector('.log-speaker')) {
            const raw = line.innerHTML.trim();
            line.innerHTML = `<span class="log-speaker">${escapeHtml(speaker)}</span><span class="log-text">${line.innerHTML.trim()}</span>`;
        }

        if (speaker !== lastSpeaker) {
            bgToggle = 1 - bgToggle;
            lastSpeaker = speaker;
        }
        line.classList.add(`log-bg-${bgToggle}`);
    });

    container.querySelectorAll('.log-line').forEach((line, idx) => {
        line.style.setProperty('--li', idx);
    });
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
let parallaxActive = false;     // 鼠标是否已进入过窗口（未进入前不启动循环）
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
        parallaxActive = true;
        ensureParallaxLoop();
        scheduleIdleReset();
    };

    document.addEventListener('mousemove', onMove);

    // 鼠标移出文档 / 窗口失焦：平滑回落（目标归零，由循环缓动过去）
    document.addEventListener('mouseleave', startParallaxReset);
    document.addEventListener('mouseenter', () => { parallaxActive = true; });
    window.addEventListener('blur', startParallaxReset);
    window.addEventListener('focus', () => { parallaxActive = true; });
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
            if (!parallaxActive) return; // 鼠标已离开：彻底停下，等下次进入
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
    updateBackgroundParallax();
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
            `translate(calc(-100vw + ${mouseX * -140}px), calc(-100vh + ${mouseY * -140}px))`;
    }
}

// ====== 背景视差 ======
let bgParallaxRunning = false;

function initBackgroundParallax() {
    // 背景网格的位移已由视差主循环 applyParallax() 统一驱动
    // （回落 / 接管时也保持同步），此处无需再单独监听 mousemove。
}

function updateBackgroundParallax() {
    const grid = document.getElementById('backgroundGrid');
    if (grid) {
        grid.style.backgroundPosition =
            `${mouseX * -10}px ${mouseY * -10}px`;
    }
}

// ====== 光点 ======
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

/* ============================================================
   <ascii-glitch> 行内信号故障标签
   ------------------------------------------------------------
   以下为「标签演示.html」原版实现，行为分毫未改：
   · 行内元素，继承父级字体/行高/颜色，不破坏排版
   · 读取原文本，按字符拆成 <span>，每字符独立 setTimeout 递归刷新
   · 随机替换为可打印 ASCII（33–126），空格不替换
   · 低概率触发一次性「抽帧」动画：clip-path 横切 + translate/skewX
     + 红青 text-shadow RGB 分离，steps() 硬切，不做平滑补间
   · mode="hard"：抽帧概率提升至 22%，并随机启用更强撕裂动画
   · 标签从 DOM 移除时清空全部定时器
   · 支持 prefers-reduced-motion
   追加：destroyGlitches() 供切换文件时主动销毁旧内容里的标签，
   避免后台递归空耗 CPU。
   ============================================================ */
class AsciiGlitch extends HTMLElement {
    static get observedAttributes() {
        return ['min', 'max', 'chars', 'mode'];
    }

    constructor() {
        super();
        this._timers = [];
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
        if (this._inited) return;
        this._inited = true;

        const text = this.textContent;
        // 记录原始文本：故障启动后 textContent 会变成乱码字符，
        // 内容区标题需要据此复现一个全新的实时故障标签
        this._originalText = text;
        this.textContent = '';

        for (const ch of text) {
            const span = document.createElement('span');
            span.textContent = ch;
            this.appendChild(span);
            if (ch !== ' ') this._loop(span);
        }
    }

    disconnectedCallback() {
        this._timers.forEach(clearTimeout);
        this._timers = [];
    }

    attributeChangedCallback(name) {
        if (name === 'chars') this._pool = this._buildPool();
    }

    _loop(span) {
        const tick = () => {
            span.textContent = this._randChar();

            const chance = this._glitchChance();
            if (Math.random() < chance) {
                const hard = this.getAttribute('mode') === 'hard';
                const cls = hard && Math.random() < 0.5 ? 'tear' : 'flick';
                span.classList.remove('flick', 'tear');
                void span.offsetWidth;          // 强制回流以重启动画
                span.classList.add(cls);
            }

            const t = setTimeout(() => this._loop(span), this._delay());
            this._timers.push(t);
        };
        tick();
    }
}

customElements.define('ascii-glitch', AsciiGlitch);

// 销毁指定范围内所有故障标签的定时器，用于内容切换前的清理
function destroyGlitches(root) {
    if (!root) return;
    root.querySelectorAll('ascii-glitch').forEach(el => {
        if (typeof el.disconnectedCallback === 'function') {
            el.disconnectedCallback();
        }
    });
}



/* ============================================================
   移动端目录交互（重构版 · 不改动以上任何原有功能）
   ------------------------------------------------------------
   修复要点（对应两个问题）：
   【问题1】手机竖屏目录按钮被遮挡 / 横屏不能点击滑动
     - 按钮 z-index 提到顶层，避开视差层与窗口标题栏遮挡；
     - 横屏同样进入 mobile-mode，只是布局为并排 + 手势唤出覆盖层，
       手势与点击在横屏下同样生效；遮罩只在打开时出现，不拦截点击。
   【问题2】电脑宽屏出现目录按钮
     - 单一总开关 html.mobile-mode；触屏笔记本（宽屏 + 精细指针）
       判为桌面，绝不进入移动模式；
     - 一旦检测到真实鼠标事件，彻底清除移动模式的所有类与注入元素。
   判定策略：不依赖机型 UA，靠「输入能力 + 视口 + 真实事件」三重判定。
   ============================================================ */
(function initMobileNav() {
    var html = document.documentElement;
    var VC = function () { return document.querySelector('.windows-container'); };
    var DIR = function () { return document.querySelector('.directory-window'); };
    var HEADER = function () { return document.querySelector('.content-header'); };

    var mode = 'unknown';   // 'touch' | 'mouse' | 'unknown'
    var mobileOn = false;

    function isCoarse() {
        return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    }
    function hasTouchCapability() {
        return ('ontouchstart' in window) ||
            (navigator.maxTouchPoints > 0) ||
            (navigator.msMaxTouchPoints > 0) ||
            isCoarse();
    }
    function isPortrait() {
        return window.innerHeight >= window.innerWidth;
    }
    // 是否应进入移动模式：有触摸能力，且不是「宽屏 + 精细指针」的桌面
    function shouldBeMobile() {
        if (mode === 'mouse') return false;
        if (!hasTouchCapability()) return false;
        var wideFine = window.innerWidth >= 1100 && !isCoarse();
        if (wideFine) return false;
        return true;
    }

    /* ---------- 进入 / 退出移动模式 ---------- */
    function enterMobile() {
        if (mobileOn) { applyLayout(); ensureUI(); return; }
        mobileOn = true;
        html.classList.add('mobile-mode', 'touch-device');
        applyLayout();
        ensureUI();
    }
    function exitMobile() {
        mobileOn = false;
        // 彻底清除移动模式痕迹，回到纯桌面逻辑（修复问题2）
        html.classList.remove(
            'mobile-mode', 'is-phone', 'layout-drawer', 'layout-side',
            'nav-overlay', 'drawer-ready', 'nav-ready', 'touch-device',
            'device-phone', 'nav-open'
        );
        document.body.classList.remove('nav-open');
        var b = document.querySelector('.nav-fab-top'); if (b && b.parentNode) b.parentNode.removeChild(b);
        var s = document.querySelector('.nav-scrim'); if (s && s.parentNode) s.parentNode.removeChild(s);
        var vc = VC(); if (vc) vc.classList.remove('nav-open');
    }
    function applyLayout() {
        if (!mobileOn) return;
        if (isPortrait()) {
            html.classList.add('layout-drawer', 'is-phone');
            html.classList.remove('layout-side', 'nav-overlay');
        } else {
            // 横屏：并排 + 覆盖层，按钮隐藏，手势仍可唤出目录
            html.classList.add('layout-side');
            html.classList.remove('layout-drawer', 'is-phone');
        }
    }

    /* ---------- 抽屉开合 ---------- */
    function drawerActive() {
        var vc = VC();
        return !!vc && vc.classList.contains('nav-open');
    }
    function openDrawer() {
        var vc = VC(); if (!vc) return;
        vc.classList.add('nav-open');
        html.classList.add('nav-open');
        document.body.classList.add('nav-open');
        // 横屏用覆盖层形态，让目录浮在内容之上
        if (!isPortrait()) html.classList.add('nav-overlay');
    }
    function closeDrawer() {
        var vc = VC(); if (!vc) return;
        vc.classList.remove('nav-open');
        html.classList.remove('nav-open', 'nav-overlay');
        document.body.classList.remove('nav-open');
    }
    function toggleDrawer() { drawerActive() ? closeDrawer() : openDrawer(); }

    /* ---------- 注入 UI（左上角按钮 + 遮罩） ---------- */
    function ensureUI() {
        if (!VC()) return;
        if (!document.querySelector('.nav-fab-top')) {
            var btn = document.createElement('button');
            btn.className = 'nav-fab-top';
            btn.type = 'button';
            btn.setAttribute('aria-label', '打开目录');
            btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="14" aria-hidden="true">' +
                '<path fill="currentColor" d="M3 6h18v2H3V6m0 5h18v2H3v-2m0 5h18v2H3v-2z"/></path></svg>' +
                '<span>目录</span>';
            btn.addEventListener('click', function (e) { e.stopPropagation(); toggleDrawer(); });
            document.body.appendChild(btn);
        }
        var dir = DIR();
        if (dir && !dir.querySelector('.nav-scrim')) {
            var scrim = document.createElement('div');
            scrim.className = 'nav-scrim';
            scrim.addEventListener('click', closeDrawer);
            dir.appendChild(scrim);
        }
    }

    /* ---------- 手势：点标题 + 边缘滑动（触摸/鼠标通用判定） ---------- */
    function bindGestures() {
        var header = HEADER();
        if (header && !header._navBound) {
            header._navBound = true;
            header.addEventListener('click', function () {
                if (!mobileOn) return;
                toggleDrawer();
            });
        }

        var EDGE = 30, MIN_DX = 60, VEL = 0.3;
        var startX = 0, startY = 0, startT = 0, fromEdge = false, tracking = false, usingTouch = true;

        function down(x, y, touch) {
            if (!mobileOn) return;
            startX = x; startY = y; startT = Date.now();
            fromEdge = x <= EDGE; tracking = true; usingTouch = touch;
        }
        function move(x, y, cancelable, prevent) {
            if (!mobileOn || !tracking) return;
            var dx = x - startX, dy = y - startY;
            if (Math.abs(dy) > Math.abs(dx)) { tracking = false; return; }
            if (fromEdge && dx > 20 && !drawerActive()) {
                openDrawer(); tracking = false;
                if (cancelable && prevent) prevent();
                return;
            }
            if (drawerActive() && dx < -20) { closeDrawer(); tracking = false; }
        }
        function up(x) {
            if (!mobileOn || !tracking) return;
            var dx = x - startX, dt = Date.now() - startT;
            var vel = dt > 0 ? Math.abs(dx) / dt : 0;
            if (dx > MIN_DX && vel > VEL && !drawerActive()) openDrawer();
            else if (dx < -MIN_DX && vel > VEL && drawerActive()) closeDrawer();
            tracking = false;
        }

        // 触摸
        document.addEventListener('touchstart', function (e) {
            var t = e.touches[0]; down(t.clientX, t.clientY, true);
        }, { passive: true });
        document.addEventListener('touchmove', function (e) {
            var t = e.touches[0];
            move(t.clientX, t.clientY, e.cancelable, function () { e.preventDefault(); });
        }, { passive: false });
        document.addEventListener('touchend', function (e) {
            up(e.changedTouches[0].clientX);
        }, { passive: true });

        // 鼠标（桌面宽屏不进移动模式，这里主要服务于窄窗触摸混合场景）
        document.addEventListener('mousedown', function (e) { down(e.clientX, e.clientY, false); });
        document.addEventListener('mouseup', function (e) { up(e.clientX); });
    }

    /* ---------- 键盘 / 返回键 ---------- */
    function bindKeys() {
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && drawerActive()) closeDrawer();
        });
        window.addEventListener('popstate', function () {
            if (drawerActive()) { closeDrawer(); history.pushState(null, '', location.href); }
        });
        if (history.pushState) history.pushState(null, '', location.href);
    }

    /* ---------- 选中文件后自动收起（仅竖屏） ---------- */
    function bindAutoClose() {
        document.addEventListener('click', function (e) {
            var item = e.target.closest && e.target.closest('.file-item');
            if (item && mobileOn && isPortrait()) {
                setTimeout(closeDrawer, 60);
            }
        });
    }

    /* ---------- 启动流程 ---------- */
    function decide() {
        if (shouldBeMobile()) enterMobile();
        else exitMobile();
    }

    function boot() {
        bindGestures(); bindKeys(); bindAutoClose();

        // 初始判定
        decide();

        // 真实输入事件锁定（触摸 -> 移动；鼠标 -> 桌面并彻底清理）
        window.addEventListener('touchstart', function () {
            mode = 'touch'; decide();
        }, { once: false, passive: true });
        window.addEventListener('pointerdown', function (e) {
            if (e.pointerType === 'touch') { mode = 'touch'; decide(); }
            else if (e.pointerType === 'mouse') { mode = 'mouse'; exitMobile(); }
        }, { passive: true });
        window.addEventListener('mousemove', function (e) {
            // 过滤触摸设备合成的假 mouse 事件
            if (e.detail === 0 && hasTouchCapability()) return;
            mode = 'mouse'; exitMobile();
        }, { once: true, passive: true });

        // 兜底：确保入口一定出现
        setTimeout(function () { if (mode === 'unknown') decide(); }, 400);
        setTimeout(function () { decide(); }, 1200);

        // 方向 / 尺寸变化
        var rt;
        window.addEventListener('resize', function () {
            clearTimeout(rt);
            rt = setTimeout(function () {
                if (mode === 'mouse') { exitMobile(); return; }
                decide();
                if (!isPortrait()) closeDrawer();
            }, 160);
        });
        window.addEventListener('orientationchange', function () {
            setTimeout(function () {
                if (mode === 'mouse') return;
                applyLayout(); closeDrawer();
            }, 220);
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();

