// ==================== 标签页切换功能 ====================
function renderFeatureLists() { window.XworkNavigation.render(); }

const pwaDisplayMode = window.matchMedia('(display-mode: standalone)');
function syncPwaRefreshButton() {
    const isPwa = pwaDisplayMode.matches || navigator.standalone === true;
    document.documentElement.classList.toggle('pwa-mode', isPwa);
    document.getElementById('pwa-refresh').hidden = !isPwa;
}
syncPwaRefreshButton();
pwaDisplayMode.addEventListener?.('change', syncPwaRefreshButton);
document.getElementById('pwa-refresh').addEventListener('click', () => location.reload());

function switchTab(tabId, button, userInitiated = false) {
    if (document.getElementById(tabId)?.hidden) return;
    if (tabId === 'image-downloader') ensureDownloader();
    if (userInitiated) window.XworkNavigation.noteInteraction();
    if (userInitiated && tabId !== 'ai-chat') window.XworkChat?.cancel();
    // 隐藏所有标签内容
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
    });

    // 移除所有标签按钮的激活状态
    document.querySelectorAll('.tab-button').forEach(button => {
        button.classList.remove('active');
    });

    // 显示选中的标签内容
    document.getElementById(tabId).classList.add('active');

    // 激活对应的标签按钮
    button.classList.add('active');
    window.XworkNavigation.syncActiveNav();
    renderFeatureLists();

    if (userInitiated && tabId === 'ai-chat') window.XworkChat?.open();

    // 如果切换到秒表标签，重新初始化秒表显示
    if (tabId === 'stopwatch') {
        // 更新所有运行中的计时器显示
        for (let i = 1; i <= 4; i++) {
            if (stopwatchTimers[i]) {
                stopwatchUpdateTimer(i);
            }
        }
    }
}

function switchTimeMode(modeId, button) {
    document.querySelectorAll('#time-calculator .mode-panel').forEach(panel => {
        panel.classList.toggle('active', panel.id === modeId);
    });
    document.querySelectorAll('#time-calculator .time-mode-button').forEach(modeButton => {
        const active = modeButton === button;
        modeButton.classList.toggle('active', active);
        modeButton.setAttribute('aria-pressed', String(active));
    });
}

// ==================== 邮箱生成器功能 ====================
function emailGenerateEmail() {
    const length = 5;
    const charset = "abcdefghijklmnopqrstuvwxyz0123456789";
    let email = "XU";
    for (let i = 0, n = charset.length; i < length; ++i) {
        email += charset.charAt(Math.floor(Math.random() * n));
    }
    email += "@test.com";
    document.getElementById("email").value = email;
}

function emailGeneratePassword() {
    const groups = [
        "abcdefghjkmnopqrstuvwxyz",
        "ABCDEFGHJKMNPQRSTUVWXYZ",
        "23456789",
        "./!@#"
    ];
    const charset = groups.join('');
    const randomIndex = length => {
        const limit = Math.floor(0x100000000 / length) * length;
        let value;
        do {
            value = crypto.getRandomValues(new Uint32Array(1))[0];
        } while (value >= limit);
        return value % length;
    };
    const password = groups.map(group => group[randomIndex(group.length)]);
    while (password.length < 16) password.push(charset[randomIndex(charset.length)]);
    for (let i = password.length - 1; i > 0; i--) {
        const j = randomIndex(i + 1);
        [password[i], password[j]] = [password[j], password[i]];
    }
    document.getElementById("password").value = password.join('');
}

function emailCopyToClipboard(elementId) {
    const element = document.getElementById(elementId);
    element.select();
    element.setSelectionRange(0, 99999);
    document.execCommand("copy");

    // 显示成功提示
    const originalText = elementId === "email" ? "邮箱" : "密码";
    const successDiv = document.createElement('div');
    successDiv.className = 'success-message';
    successDiv.textContent = `${originalText}已复制到剪贴板！`;

    // 插入到按钮后面
    const button = event.target;
    button.parentNode.insertBefore(successDiv, button.nextSibling);

    // 3秒后移除提示
    setTimeout(() => {
        successDiv.remove();
    }, 2000);
}

// ==================== 日期计算器功能 ====================
function dateFormatDate(date) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return `${year}年${month}月${day}日`;
}

// 获取星期几的函数
function dateGetWeekday(date) {
    const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    return weekdays[date.getDay()];
}

function dateCalculateDates() {
    const startValue = document.getElementById("startDate").value;
    const [year, month, day] = startValue.split('-').map(Number);
    const startDate = new Date(year, month - 1, day);
    const interval = Number(document.getElementById("interval").value);
    const totalDays = Number(document.getElementById("totalDays").value);

    if (!startValue || !Number.isFinite(startDate.getTime()) ||
        startDate.getFullYear() !== year || startDate.getMonth() !== month - 1 || startDate.getDate() !== day ||
        !Number.isSafeInteger(interval) || !Number.isSafeInteger(totalDays) || interval <= 0 || totalDays <= 0) {
        alert('请输入有效的日期和天数');
        return;
    }
    if (Math.floor(totalDays / interval) + 1 > 1000) {
        alert('最多显示 1000 个日期，请增大间隔或缩短持续天数');
        return;
    }

    const resultTableBody = document.getElementById("dateResultTableBody");
    resultTableBody.innerHTML = '';

    const dates = [];
    let currentDate = new Date(startDate);
    dates.push({ days: 0, date: new Date(currentDate) });

    let totalAddedDays = 0;
    while (totalAddedDays + interval <= totalDays) {
        currentDate.setDate(currentDate.getDate() + interval);
        totalAddedDays += interval;
        dates.push({ days: totalAddedDays, date: new Date(currentDate) });
    }

    // 更新摘要信息
    document.getElementById("dateResultCount").textContent = dates.length;
    document.getElementById("dateSummaryStart").textContent = dateFormatDate(dates[0].date);
    document.getElementById("dateSummaryEnd").textContent = dateFormatDate(dates[dates.length - 1].date);
    document.getElementById("dateSummaryInterval").textContent = interval + " 天";

    // 填充表格
    dates.forEach((item, index) => {
        const row = document.createElement("tr");
        row.className = "hover:bg-gray-50 transition-colors";

        const indexCell = document.createElement("td");
        indexCell.className = "px-4 py-3 text-center text-gray-500";
        indexCell.textContent = index + 1;
        row.appendChild(indexCell);

        const daysCell = document.createElement("td");
        daysCell.className = "px-4 py-3 text-center font-medium";
        daysCell.textContent = item.days + " 天";
        row.appendChild(daysCell);

        const dateCell = document.createElement("td");
        dateCell.className = "px-4 py-3 text-center font-semibold text-blue-600";
        dateCell.textContent = dateFormatDate(item.date);
        row.appendChild(dateCell);

        // 添加星期几列
        const weekdayCell = document.createElement("td");
        weekdayCell.className = "px-4 py-3 text-center font-medium";
        const weekday = dateGetWeekday(item.date);
        weekdayCell.textContent = weekday;

        // 根据星期几设置不同的颜色
        if (weekday === '星期六' || weekday === '星期日') {
            weekdayCell.classList.add('text-red-500', 'font-semibold');
        } else {
            weekdayCell.classList.add('text-green-600');
        }

        row.appendChild(weekdayCell);

        resultTableBody.appendChild(row);
    });

    // 显示结果，隐藏空状态
    document.getElementById("dateResultContainer").classList.remove("hidden");
    document.getElementById("dateEmptyState").style.display = "none";
}

// ==================== X秒后计算器功能 ====================
let secondsCurrentTimeInterval;

function secondsFormatDateTime(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

function secondsFormatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}年${month}月${day}日`;
}

function secondsFormatTime(date) {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${hours}:${minutes}:${seconds}`;
}

function secondsGetWeekday(date) {
    const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    return weekdays[date.getDay()];
}

function secondsGetDayOfYear(date) {
    const start = new Date(date.getFullYear(), 0, 0);
    const diff = date - start;
    const oneDay = 1000 * 60 * 60 * 24;
    return Math.floor(diff / oneDay);
}

function secondsBreakdownSeconds(totalSeconds) {
    const days = Math.floor(totalSeconds / (24 * 60 * 60));
    const remainingSecondsAfterDays = totalSeconds % (24 * 60 * 60);

    const hours = Math.floor(remainingSecondsAfterDays / (60 * 60));
    const remainingSecondsAfterHours = remainingSecondsAfterDays % (60 * 60);

    const minutes = Math.floor(remainingSecondsAfterHours / 60);
    const secs = remainingSecondsAfterHours % 60;

    return { days, hours, minutes, seconds: secs };
}

function secondsFormatBreakdown(breakdown) {
    const parts = [];
    if (breakdown.days > 0) {
        parts.push(`${breakdown.days} 天`);
    }
    if (breakdown.hours > 0) {
        parts.push(`${breakdown.hours} 小时`);
    }
    if (breakdown.minutes > 0) {
        parts.push(`${breakdown.minutes} 分钟`);
    }
    if (breakdown.seconds > 0 || parts.length === 0) {
        parts.push(`${breakdown.seconds} 秒`);
    }

    return parts.join(' ');
}

function secondsUpdateCurrentTime() {
    const now = new Date();
    document.getElementById("currentTime").textContent = secondsFormatDateTime(now);
}

function secondsCalculateFutureTime() {
    const seconds = parseInt(document.getElementById("seconds").value);

    if (isNaN(seconds) || seconds < 0) {
        alert('请输入有效的非负秒数');
        document.getElementById("seconds").focus();
        return;
    }

    const now = new Date();
    const futureTime = new Date(now.getTime() + seconds * 1000);

    // 更新显示
    document.getElementById("inputSecondsDisplay").textContent = seconds;
    document.getElementById("futureTime").textContent = secondsFormatDateTime(futureTime);
    document.getElementById("futureDate").textContent = secondsFormatDate(futureTime);
    document.getElementById("futureTimeOnly").textContent = secondsFormatTime(futureTime);
    document.getElementById("futureWeekday").textContent = secondsGetWeekday(futureTime);
    document.getElementById("futureYearDay").textContent = `一年中的第 ${secondsGetDayOfYear(futureTime)} 天`;

    // 分解秒数
    const breakdown = secondsBreakdownSeconds(seconds);
    document.getElementById("durationBreakdown").textContent = secondsFormatBreakdown(breakdown);

    // Unix时间戳
    document.getElementById("unixTimestamp").textContent = Math.floor(futureTime.getTime() / 1000);

    // 显示结果
    document.getElementById("secondsResult").classList.remove("hidden");

    // 滚动到结果区域
    document.getElementById("secondsResult").scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function secondsCopyResult() {
    const resultText = `${document.getElementById("inputSecondsDisplay").textContent} 秒后的时间是: ${document.getElementById("futureTime").textContent}`;
    navigator.clipboard.writeText(resultText).then(() => {
        // 显示复制成功提示
        const copySuccess = document.getElementById("secondsCopySuccess");
        copySuccess.classList.remove("hidden");
        setTimeout(() => {
            copySuccess.classList.add("hidden");
        }, 2000);
    }).catch(err => {
        console.error('复制失败: ', err);
        alert('复制失败，请手动复制');
    });
}

// 初始化当前时间显示
secondsUpdateCurrentTime();
secondsCurrentTimeInterval = setInterval(secondsUpdateCurrentTime, 1000);

// 绑定复制按钮事件
document.getElementById("secondsCopyBtn")?.addEventListener("click", secondsCopyResult);

// ==================== 秒表功能 ====================
const stopwatchTimers = [null, null, null, null, null];
const stopwatchStartTimes = [null, null, null, null, null];
const stopwatchElapsedTimes = [0, 0, 0, 0, 0];
const stopwatchCounts = [0, 0, 0, 0, 0];
const stopwatchTotalSeconds = [0, 0, 0, 0, 0];

function stopwatchStartTimer(index) {
    if (stopwatchTimers[index]) return;
    stopwatchStartTimes[index] = new Date() - stopwatchElapsedTimes[index];
    stopwatchTimers[index] = setInterval(() => stopwatchUpdateTimer(index), 100);
}

function stopwatchStopTimer(index) {
    if (stopwatchTimers[index]) {
        clearInterval(stopwatchTimers[index]);
        stopwatchTimers[index] = null;
    }
}

function stopwatchResetTimer(index) {
    stopwatchStopTimer(index);
    stopwatchElapsedTimes[index] = 0;
    stopwatchStartTimes[index] = null;
    document.getElementById(`time${index}`).innerText = "00:00:00";
    stopwatchCounts[index] = 0;
    stopwatchTotalSeconds[index] = 0;
    document.getElementById(`count${index}`).innerText = stopwatchCounts[index];
    document.getElementById(`totalSeconds${index}`).innerText = stopwatchTotalSeconds[index];
    document.getElementById(`countLog${index}`).innerHTML = "";
}

function stopwatchUpdateTimer(index) {
    if (!stopwatchStartTimes[index]) return;
    stopwatchElapsedTimes[index] = new Date() - stopwatchStartTimes[index];
    const totalSecs = stopwatchElapsedTimes[index] / 1000;

    const hours = String(Math.floor(totalSecs / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((totalSecs % 3600) / 60)).padStart(2, '0');
    const seconds = String(Math.floor(totalSecs % 60)).padStart(2, '0');
    const milliseconds = String(Math.floor((totalSecs * 1000) % 1000)).padStart(3, '0').substring(0, 2);

    document.getElementById(`time${index}`).innerText = `${hours}:${minutes}:${seconds}.${milliseconds}`;
    stopwatchTotalSeconds[index] = totalSecs.toFixed(2);
    document.getElementById(`totalSeconds${index}`).innerText = stopwatchTotalSeconds[index] + " s";
}

function stopwatchCount(index) {
    stopwatchCounts[index]++;
    document.getElementById(`count${index}`).innerText = stopwatchCounts[index];
    const currentTime = document.getElementById(`time${index}`).innerText;
    const countLog = document.getElementById(`countLog${index}`);

    const logEntry = document.createElement("div");
    logEntry.textContent = `计数 ${stopwatchCounts[index]}: ${currentTime}`;
    countLog.prepend(logEntry);

    // 限制最多显示10条记录
    if (countLog.children.length > 10) {
        countLog.removeChild(countLog.lastChild);
    }
}

// ==================== 时间戳转换功能 ====================
const beijingDateFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23'
});

function timestampBeijingParts(date) {
    return Object.fromEntries(beijingDateFormatter.formatToParts(date).map(part => [part.type, part.value]));
}

function timestampUpdateCurrentTimestamp() {
    const now = Date.now();
    const currentTs = Math.floor(now / 1000);
    document.getElementById("currentTimestamp").innerText = currentTs;
    const parts = timestampBeijingParts(now);
    document.getElementById("currentTimestampDate").textContent =
        `${parts.year}年${parts.month}月${parts.day}日 ${timestampPad(parts.hour)}:${timestampPad(parts.minute)}:${timestampPad(parts.second)}（北京时间）`;
}

function timestampPad(num) {
    return num.toString().padStart(2, '0');
}

function timestampShowTooltip(tooltipId) {
    const tooltip = document.getElementById(tooltipId);
    if (tooltip) {
        const parent = tooltip.closest('.tooltip');
        if (parent) {
            parent.classList.add("show");
            setTimeout(() => parent.classList.remove("show"), 1500);
        }
    }
}

function timestampCopyText(text, tooltipId) {
    navigator.clipboard.writeText(text.toString().trim()).then(() => {
        timestampShowTooltip(tooltipId);
    }).catch(err => {
        console.error('复制失败: ', err);
        alert('复制失败，请手动复制');
    });
}

function timestampCopyCurrentTimestamp() {
    const currentTsNum = document.getElementById('currentTimestamp').innerText.trim();
    timestampCopyText(currentTsNum, 'tip-current');
}

function timestampConvertToTime() {
    const input = document.getElementById("inputTimestamp").value.trim();
    let timestamp = Number(input);
    const unit = document.getElementById("unitSelect").value;
    if (!input || !Number.isFinite(timestamp)) {
        document.getElementById("convertedTime").replaceChildren();
        alert("请输入有效的时间戳");
        return;
    }

    timestamp = unit === 'milliseconds' ? timestamp : timestamp * 1000;
    if (!Number.isFinite(timestamp) || !Number.isFinite(new Date(timestamp).getTime())) {
        document.getElementById("convertedTime").replaceChildren();
        alert("时间戳超出可转换范围");
        return;
    }
    const dateUTC = new Date(timestamp);
    const beijingDate = new Date(timestamp + 8 * 3600 * 1000);

    const utcStr = `${dateUTC.getUTCFullYear()}-${timestampPad(dateUTC.getUTCMonth()+1)}-${timestampPad(dateUTC.getUTCDate())} ` +
                 `${timestampPad(dateUTC.getUTCHours())}:${timestampPad(dateUTC.getUTCMinutes())}:${timestampPad(dateUTC.getUTCSeconds())}`;
    const bjStr = `${beijingDate.getUTCFullYear()}-${timestampPad(beijingDate.getUTCMonth()+1)}-${timestampPad(beijingDate.getUTCDate())} ` +
                `${timestampPad(beijingDate.getUTCHours())}:${timestampPad(beijingDate.getUTCMinutes())}:${timestampPad(beijingDate.getUTCSeconds())}`;
    const tsStr = Math.floor(timestamp / 1000);

    document.getElementById("convertedTime").innerHTML = `
        <div class="bg-white p-4 rounded-lg border border-gray-200">
            <div class="mb-2">
                <span class="font-medium">🌍 UTC时间：</span>
                <span class="font-mono">${utcStr}</span>
                <button class="copy-btn ml-2 text-sm" onclick="timestampCopyText('${utcStr}', 'tip-utc')">
                    <i class="fa fa-copy mr-1"></i>复制
                </button>
            </div>
            <div class="mb-2">
                <span class="font-medium">🇨🇳 北京时间：</span>
                <span class="font-mono">${bjStr}</span>
                <button class="copy-btn ml-2 text-sm" onclick="timestampCopyText('${bjStr}', 'tip-bj')">
                    <i class="fa fa-copy mr-1"></i>复制
                </button>
            </div>
            <div>
                <span class="font-medium">🕓 Unix时间戳：</span>
                <span class="font-mono">${tsStr}</span>
                <button class="copy-btn ml-2 text-sm" onclick="timestampCopyText('${tsStr}', 'tip-ts')">
                    <i class="fa fa-copy mr-1"></i>复制
                </button>
            </div>
        </div>
    `;
}

function timestampReadDate(prefix = '') {
    const read = (name, optional = false) => {
        const value = document.getElementById(prefix + name).value.trim();
        return optional && value === '' ? 0 : Number(value === '' ? NaN : value);
    };
    const [year, month, day] = ['year', 'month', 'day'].map(name => read(name));
    const [hour, minute, second] = ['hour', 'minute', 'second'].map(name => read(name, true));
    const values = [year, month, day, hour, minute, second];
    if (!values.every(Number.isInteger) || year < 1 || year > 9999 || month < 1 || month > 12 ||
        day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
        alert('请输入有效的日期和时间');
        return null;
    }
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    date.setUTCHours(hour, minute, second, 0);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        alert('请输入有效的日期和时间');
        return null;
    }
    return date;
}

function timestampConvertToTimestamp() {
    const date = timestampReadDate();
    if (!date) {
        document.getElementById("convertedTimestamp").replaceChildren();
        return;
    }
    const unit = document.getElementById("reverseUnitSelect").value;
    const timestamp = date.getTime();
    const result = unit === 'milliseconds' ? timestamp : Math.floor(timestamp / 1000);

    document.getElementById("convertedTimestamp").innerHTML = `
        <div class="bg-white p-4 rounded-lg border border-gray-200">
            <span class="font-medium">Unix时间戳：</span>
            <span class="font-mono font-bold text-blue-600">${result}</span>
            <span class="text-gray-500 ml-2">（${unit === 'milliseconds' ? '毫秒' : '秒'}）</span>
            <button class="copy-btn ml-2" onclick="timestampCopyText('${result}', 'tip-conv-ts')">
                <i class="fa fa-copy mr-1"></i>复制
            </button>
        </div>
    `;
}

function timestampConvertBJToTimestamp() {
    const date = timestampReadDate('bj_');
    if (!date) {
        document.getElementById("bjConvertedTimestamp").replaceChildren();
        return;
    }
    const unit = document.getElementById("bjUnitSelect").value;

    // 北京时间转UTC（北京时间 = UTC+8）
    const timestamp = date.getTime() - 8 * 3600 * 1000;
    const result = unit === 'milliseconds' ? timestamp : Math.floor(timestamp / 1000);

    document.getElementById("bjConvertedTimestamp").innerHTML = `
        <div class="bg-white p-4 rounded-lg border border-gray-200">
            <span class="font-medium">Unix时间戳：</span>
            <span class="font-mono font-bold text-blue-600">${result}</span>
            <span class="text-gray-500 ml-2">（${unit === 'milliseconds' ? '毫秒' : '秒'}）</span>
            <button class="copy-btn ml-2" onclick="timestampCopyText('${result}', 'tip-bj-ts')">
                <i class="fa fa-copy mr-1"></i>复制
            </button>
        </div>
    `;
}

const formatOverlay = document.getElementById('format-overlay');
const formatInput = document.getElementById('format-input');
let formatTarget = 'utc';
let formatParts = null;
let formatTrigger = null;

function closeFormatOverlay() {
    formatOverlay.hidden = true;
    document.body.style.overflow = '';
    formatTrigger?.focus();
}

function readCompactDate(value) {
    if (!/^\d{14}$/.test(value)) return null;
    const parts = [value.slice(0, 4), value.slice(4, 6), value.slice(6, 8),
        value.slice(8, 10), value.slice(10, 12), value.slice(12, 14)].map(Number);
    const [year, month, day, hour, minute, second] = parts;
    if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31 ||
        hour > 23 || minute > 59 || second > 59) return null;
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    date.setUTCHours(hour, minute, second, 0);
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return parts;
}

document.querySelectorAll('[data-format-target]').forEach(button => {
    button.addEventListener('click', () => {
        formatTarget = button.dataset.formatTarget;
        formatTrigger = button;
        formatParts = null;
        formatInput.value = '';
        document.getElementById('format-title').textContent =
            `格式转换 · ${formatTarget === 'bj' ? '北京时间' : 'UTC 时间'}`;
        document.getElementById('format-status').textContent = '';
        document.getElementById('format-preview').textContent = '转换结果会显示在这里';
        document.getElementById('format-confirm').disabled = true;
        formatOverlay.hidden = false;
        document.body.style.overflow = 'hidden';
        formatInput.focus();
    });
});
formatInput.addEventListener('input', () => {
    formatParts = null;
    document.getElementById('format-status').textContent = '';
    document.getElementById('format-preview').textContent = '转换结果会显示在这里';
    document.getElementById('format-confirm').disabled = true;
});
document.getElementById('format-convert').addEventListener('click', () => {
    formatParts = readCompactDate(formatInput.value.trim());
    if (!formatParts) {
        document.getElementById('format-status').textContent = '请输入有效的14位日期时间，例如 20261109082226';
        document.getElementById('format-preview').textContent = '转换结果会显示在这里';
        document.getElementById('format-confirm').disabled = true;
        return;
    }
    const [year, month, day, hour, minute, second] = formatParts;
    document.getElementById('format-status').textContent = '';
    document.getElementById('format-preview').textContent =
        `${year}年${timestampPad(month)}月${timestampPad(day)}号${timestampPad(hour)}点${timestampPad(minute)}分${timestampPad(second)}秒（${formatTarget === 'bj' ? '北京时间' : 'UTC 时间'}）`;
    document.getElementById('format-confirm').disabled = false;
});
formatInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') document.getElementById('format-convert').click();
});
document.getElementById('format-confirm').addEventListener('click', () => {
    if (!formatParts) return;
    const prefix = formatTarget === 'bj' ? 'bj_' : '';
    ['year', 'month', 'day', 'hour', 'minute', 'second'].forEach((field, index) => {
        document.getElementById(prefix + field).value = formatParts[index];
    });
    const result = document.getElementById(formatTarget === 'bj' ? 'bjConvertedTimestamp' : 'convertedTimestamp');
    closeFormatOverlay();
    if (formatTarget === 'bj') timestampConvertBJToTimestamp();
    else timestampConvertToTimestamp();
    result.scrollIntoView({ block: 'nearest' });
});
document.getElementById('format-close').addEventListener('click', closeFormatOverlay);
formatOverlay.addEventListener('click', event => {
    if (event.target === formatOverlay) closeFormatOverlay();
});
formatOverlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeFormatOverlay();
    if (event.key !== 'Tab') return;
    const focusable = [...formatOverlay.querySelectorAll('input, button:not([disabled])')];
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

// 初始化时间戳更新
timestampUpdateCurrentTimestamp();
setInterval(timestampUpdateCurrentTimestamp, 1000);

// ==================== 页面加载初始化 ====================
document.addEventListener('DOMContentLoaded', function() {
    // 刷新后只恢复工具顺序，其他输入回到页面默认值。
    document.querySelectorAll('input[id]:not([readonly]), textarea[id]:not([readonly])').forEach(field => {
        field.value = field.defaultValue;
    });
    document.querySelectorAll('select[id]').forEach(field => {
        field.selectedIndex = [...field.options].findIndex(option => option.defaultSelected);
        if (field.selectedIndex < 0) field.selectedIndex = 0;
    });
    window.XworkNavigation.initialize();

    // 初始化邮箱生成器
    emailGenerateEmail();
    emailGeneratePassword();

    // 初始化日期计算器（显示空状态）
    document.getElementById("dateEmptyState").style.display = "block";

    // 初始化X秒后计算器
    secondsCalculateFutureTime();

    // 为日期计算器输入框添加回车键支持
    const dateInputs = ['startDate', 'interval', 'totalDays'];
    dateInputs.forEach(id => {
        document.getElementById(id)?.addEventListener('keypress', function(e) {
            if (e.key === 'Enter') {
                dateCalculateDates();
            }
        });
    });

    // 为X秒后计算器输入框添加回车键支持
    document.getElementById('seconds')?.addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            secondsCalculateFutureTime();
        }
    });

    // 为时间戳转换输入框添加回车键支持
    document.getElementById('inputTimestamp')?.addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            timestampConvertToTime();
        }
    });

    // 设置当前日期为默认起始日期（如果未设置）
    if (!document.getElementById("startDate").value) {
        const today = new Date();
        const formattedDate = `${today.getFullYear()}-${timestampPad(today.getMonth() + 1)}-${timestampPad(today.getDate())}`;
        document.getElementById("startDate").value = formattedDate;
    }

    // 设置北京时间输入框的默认值为当前时间
    const now = new Date();
    for (const field of ['year', 'month', 'day', 'hour', 'minute', 'second']) {
        const getter = field === 'year' ? 'getUTCFullYear' :
            field === 'month' ? 'getUTCMonth' :
            field === 'day' ? 'getUTCDate' :
            field === 'hour' ? 'getUTCHours' :
            field === 'minute' ? 'getUTCMinutes' : 'getUTCSeconds';
        document.getElementById(field).value = now[getter]() + (field === 'month' ? 1 : 0);
    }
    const beijing = timestampBeijingParts(now);
    for (const field of ['year', 'month', 'day', 'hour', 'minute', 'second']) {
        document.getElementById(`bj_${field}`).value = beijing[field];
    }

    console.log("实用工具集合已加载完成！");
});
// Guests do not need the image importer. Load only once access is confirmed.
let loadingDownloader = false;
function ensureDownloader() {
    if (loadingDownloader || !window.XworkAuth?.canDownload?.()) return;
    loadingDownloader = true;
    const section = document.getElementById('image-downloader');
    const script = document.createElement('script');
    section.inert = true;
    script.src = document.getElementById('download-module').dataset.src;
    script.onload = () => { section.inert = false; };
    script.onerror = () => {
        loadingDownloader = false;
        section.inert = false;
        document.getElementById('image-status').textContent = '图片工具加载失败，请重新打开图片下载器。';
        script.remove();
    };
    document.head.append(script);
}
window.addEventListener('xwork-download-access-change', event => {
    if (event.detail.allowed) ensureDownloader();
});
