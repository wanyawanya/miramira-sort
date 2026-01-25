/* app.js
 * Mirror,Mirror 曲ソート（未聴はランキング外）
 * 表記：Battle → Choice
 * 追加：出てくる曲の順番をランダム化（init時にシャッフル）
 * 追加：同一◯位（同率）表示に対応（結果をequalでグルーピング）
 * 仕様：同率◯位がN曲なら、次の順位は「◯+N位」（順位を飛ばす）
 */

(function () {
    "use strict";

    // ====== オプション ======
    // true: 起動のたびに曲順をシャッフル（おすすめ）
    // false: song.js の順番のまま
    const RANDOMIZE_SONG_ORDER = true;

    // Fisher–Yates shuffle（in-place）
    function shuffle(array) {
        for (let i = array.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [array[i], array[j]] = [array[j], array[i]];
        }
    }

    // ====== 曲リスト ======
    const songs = Array.isArray(window.SONGS) ? window.SONGS.slice() : [];
    if (!songs.length) {
        console.error("SONGS が読み込めていません。song.js を確認してください。");
    }

    // ====== DOM ======
    const elBattleText = document.getElementById("battleText");
    const elBattleSub = document.getElementById("battleSub");
    const elBar = document.getElementById("bar");

    const elLeftBtn = document.getElementById("leftBtn");
    const elRightBtn = document.getElementById("rightBtn");
    const elLeftText = document.getElementById("leftText");
    const elRightText = document.getElementById("rightText");

    const elTieBtn = document.getElementById("tieBtn");
    const elBothUnknownBtn = document.getElementById("bothUnknownBtn");
    const elLeftUnknownBtn = document.getElementById("leftUnknownBtn");
    const elRightUnknownBtn = document.getElementById("rightUnknownBtn");

    const elResetBtn = document.getElementById("resetBtn");
    const elUndoBtn = document.getElementById("undoBtn");
    const elResultField = document.getElementById("resultField");

    // ====== Sort State ======
    let namMember = songs;
    let lstMember = [];
    let parent = [];
    let equal = [];
    let rec = [];
    let cmp1, cmp2;
    let head1, head2;
    let nrec;

    let numQuestion;
    let totalSize;
    let finishSize;
    let finishFlag;

    // ====== 未聴管理 ======
    let unknownFlags = [];
    let unknownOrder = [];

    function markUnknown(idx) {
        if (idx == null || idx < 0) return;
        if (!unknownFlags[idx]) {
            unknownFlags[idx] = true;
            unknownOrder.push(idx);
        }
    }

    const leftIdx = () => lstMember?.[cmp1]?.[head1];
    const rightIdx = () => lstMember?.[cmp2]?.[head2];

    // ====== Undo ======
    const history = [];

    const clone = (o) =>
        typeof structuredClone === "function"
            ? structuredClone(o)
            : JSON.parse(JSON.stringify(o));

    function save() {
        history.push(
            clone({
                lstMember,
                parent,
                equal,
                rec,
                cmp1,
                cmp2,
                head1,
                head2,
                nrec,
                numQuestion,
                totalSize,
                finishSize,
                finishFlag,
                unknownFlags,
                unknownOrder,
            })
        );
        if (history.length > 2000) history.shift();
        updateUndo();
    }

    function undo() {
        if (!history.length) return;
        const s = history.pop();
        ({
            lstMember,
            parent,
            equal,
            rec,
            cmp1,
            cmp2,
            head1,
            head2,
            nrec,
            numQuestion,
            totalSize,
            finishSize,
            finishFlag,
            unknownFlags,
            unknownOrder,
        } = s);

        finishFlag ? showResult() : render();
        updateUndo();
    }

    function updateUndo() {
        elUndoBtn.disabled = history.length === 0;
        elUndoBtn.style.opacity = history.length ? "1" : ".4";
    }

    // ====== Init ======
    function init() {
        // 起動時に曲順をランダム化（ここでだけやる：途中でやると比較履歴が壊れる）
        if (RANDOMIZE_SONG_ORDER) shuffle(namMember);

        let n = 0;
        lstMember = [];
        parent = [];
        equal = [];
        rec = [];
        history.length = 0;

        unknownFlags = new Array(namMember.length).fill(false);
        unknownOrder = [];

        lstMember[n] = namMember.map((_, i) => i);
        parent[n] = -1;
        totalSize = 0;
        n++;

        for (let i = 0; i < lstMember.length; i++) {
            if (lstMember[i].length >= 2) {
                const mid = Math.ceil(lstMember[i].length / 2);
                lstMember[n] = lstMember[i].slice(0, mid);
                totalSize += lstMember[n].length;
                parent[n++] = i;
                lstMember[n] = lstMember[i].slice(mid);
                totalSize += lstMember[n].length;
                parent[n++] = i;
            }
        }

        for (let i = 0; i <= namMember.length; i++) equal[i] = -1;

        cmp1 = lstMember.length - 2;
        cmp2 = lstMember.length - 1;
        head1 = head2 = (nrec = finishSize = 0);
        numQuestion = 1;
        finishFlag = 0;

        updateUndo();
        render();
    }

    // ====== Sort ======
    function sort(flag) {
        if (finishFlag) return;
        save();

        if (flag < 0) pushLeft();
        else if (flag > 0) pushRight();
        else pushTie();

        finalizeStep();
        render();
    }

    function pushLeft() {
        rec[nrec++] = lstMember[cmp1][head1++];
        finishSize++;
    }

    function pushRight() {
        rec[nrec++] = lstMember[cmp2][head2++];
        finishSize++;
    }

    function pushTie() {
        rec[nrec++] = lstMember[cmp1][head1++];
        // 「左の要素」と「右の要素」が同順位であることを記録
        equal[rec[nrec - 1]] = lstMember[cmp2][head2];
        rec[nrec++] = lstMember[cmp2][head2++];
        finishSize += 2;
    }

    function finalizeStep() {
        if (head1 < lstMember[cmp1].length && head2 === lstMember[cmp2].length)
            while (head1 < lstMember[cmp1].length) rec[nrec++] = lstMember[cmp1][head1++];

        if (head2 < lstMember[cmp2].length && head1 === lstMember[cmp1].length)
            while (head2 < lstMember[cmp2].length) rec[nrec++] = lstMember[cmp2][head2++];

        if (head1 === lstMember[cmp1].length && head2 === lstMember[cmp2].length) {
            for (let i = 0; i < rec.length; i++) lstMember[parent[cmp1]][i] = rec[i];
            lstMember.pop();
            lstMember.pop();
            cmp1 -= 2;
            cmp2 -= 2;
            head1 = head2 = (nrec = 0);
            rec = [];
        }
    }

    // ====== Render ======
    function render() {
        if (cmp1 < 0) {
            finishFlag = 1;
            showResult();
            return;
        }

        const pct = Math.floor((finishSize * 100) / totalSize);
        elBattleText.textContent = `Choice ${numQuestion}`;
        elBattleSub.textContent = `${pct}% sorted`;
        elBar.style.width = `${pct}%`;

        elLeftText.textContent = namMember[leftIdx()];
        elRightText.textContent = namMember[rightIdx()];

        numQuestion++;
    }

    // ====== Result helpers: 同率（equal）をグルーピング ======
    function buildRankGroups(orderIndices, isKnownFn) {
        const groups = [];
        const used = new Set();

        for (let pos = 0; pos < orderIndices.length; pos++) {
            const start = orderIndices[pos];
            if (used.has(start)) continue;

            if (isKnownFn && !isKnownFn(start)) {
                used.add(start);
                continue;
            }

            const g = [];
            let cur = start;

            // equalチェーンをたどる（cur -> equal[cur] -> ...）
            while (cur !== -1 && cur != null && !used.has(cur)) {
                if (!isKnownFn || isKnownFn(cur)) g.push(cur);
                used.add(cur);
                cur = equal[cur];
            }

            // 方向逆などの取りこぼしを拾う（安全寄り）
            let expanded = true;
            while (expanded) {
                expanded = false;
                for (let i = 0; i < orderIndices.length; i++) {
                    const x = orderIndices[i];
                    if (used.has(x)) continue;

                    if (isKnownFn && !isKnownFn(x)) {
                        used.add(x);
                        continue;
                    }

                    const y = equal[x];
                    if (y != null && y !== -1 && g.includes(y)) {
                        g.push(x);
                        used.add(x);
                        expanded = true;
                    }
                }
            }

            if (g.length) groups.push(g);
        }

        return groups;
    }

    function showResult() {
        elBattleText.textContent = "Finished";
        elBattleSub.textContent = "100% sorted";
        elBar.style.width = "100%";

        const order = lstMember[0] || [];
        const isKnown = (i) => !unknownFlags[i];

        const knownGroups = buildRankGroups(order, isKnown);
        const unknown = unknownOrder.filter((v, i, a) => a.indexOf(v) === i);

        let html = `<div class="result">
      <h2>あなたのランキング（知ってる曲）</h2>`;

        if (!knownGroups.length) {
            html += `<div class="muted">知ってる曲がありません</div>`;
        } else {
            html += `<table class="rank">`;

            let rank = 1;
            for (const g of knownGroups) {
                const label = g.length >= 2 ? `同率${rank}位` : `${rank}位`;
                const names = g.map((idx) => namMember[idx]);

                html += `<tr>
          <td class="r">${label}</td>
          <td>${names.map(n => `<div class="song">${escapeHtml(n)}</div>`).join("")}</td>
        </tr>`;

                // ★B方式：同率がN曲なら順位をNぶん飛ばす（rank += g.length）
                rank += g.length;
            }

            html += `</table>`;
        }

        html += `<h2 style="margin-top:14px;">未聴リスト</h2>`;
        html += unknown.length
            ? `<table class="rank">${unknown
                .map((i) => `<tr><td class="r">-</td><td>${escapeHtml(namMember[i])}</td></tr>`)
                .join("")}</table>`
            : `<div class="muted">未聴はありません</div>`;

        html += `
      <div class="actions">
        <button class="btn" onclick="location.reload()">もう一回</button>
      </div>
    </div>`;

        elResultField.innerHTML = html;
    }

    // HTMLに入れる文字は最低限エスケープ（曲名に<とか入っても壊れない）
    function escapeHtml(s) {
        return String(s)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#039;");
    }

    // ====== Buttons ======
    elLeftBtn.onclick = () => sort(-1);
    elRightBtn.onclick = () => sort(1);
    elTieBtn.onclick = () => sort(0);

    elLeftUnknownBtn.onclick = () => {
        markUnknown(leftIdx());
        sort(1);
    };
    elRightUnknownBtn.onclick = () => {
        markUnknown(rightIdx());
        sort(-1);
    };
    elBothUnknownBtn.onclick = () => {
        markUnknown(leftIdx());
        markUnknown(rightIdx());
        sort(0);
    };

    elUndoBtn.onclick = undo;
    elResetBtn.onclick = () => location.reload();

    document.addEventListener("keydown", (e) => {
        if (e.key === "z" || e.key === "Z") undo();
        if (finishFlag) return;
        if (e.key === "ArrowLeft") sort(-1);
        if (e.key === "ArrowRight") sort(1);
        if (e.key === "t" || e.key === "T") sort(0);
    });

    window.addEventListener("load", init);
})();
