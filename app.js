/* app.js
 * Mirror,Mirror 曲ソート（未聴はランキング外）
 * 表記：Battle → Choice
 *
 * 追加：出てくる曲の順番をランダム化（init時にシャッフル）
 *
 * ★重要：引き分け（T）は「同率確定」ではなく「選べない（soft tie）」として扱う
 * - soft tie は推移させない（A=B と B=C でも A=C を強制しない）
 * - ただしソート手順を進めるため、内部は仮で左勝ちにして進める（勝敗ログは残さない）
 *
 * 追加：結果表示で同率（同率◯位）を出す
 * - soft tie の情報を使って、結果を“読みやすい同率ブロック”にまとめる
 * - 同率ブロック内に「勝敗（A>C）が確定しているペア」が入らないようにする
 * - 同率がN曲なら次の順位は「◯+N位」（順位を飛ばす）
 */

(function () {
    "use strict";

    // ====== オプション ======
    // true: 起動のたびに曲順をシャッフル（おすすめ）
    // false: song.js の順番のまま
    const RANDOMIZE_SONG_ORDER = true;

    // soft tie（選べない）が同じペアで何度も出た時の扱い
    // - "left": いつも左を仮勝ち（安定）
    // - "right": いつも右を仮勝ち
    const SOFT_TIE_DEFAULT_WINNER = "left";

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

    // ====== Sort State（元のマージソート互換） ======
    let namMember = songs; // 表示名配列
    let lstMember = [];
    let parent = [];
    let equal = []; // ★今回は「同率確定」を使わないので、常に -1 のまま運用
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

    // ====== soft tie（選べない）管理 ======
    // unordered pair を Set で持つ（"min|max"）
    let softTieSet = new Set();

    function pairKey(a, b) {
        const x = Math.min(a, b);
        const y = Math.max(a, b);
        return `${x}|${y}`;
    }

    function addSoftTie(a, b) {
        if (a == null || b == null || a < 0 || b < 0) return;
        if (a === b) return;
        softTieSet.add(pairKey(a, b));
    }

    function hasSoftTie(a, b) {
        if (a == null || b == null || a < 0 || b < 0) return false;
        if (a === b) return false;
        return softTieSet.has(pairKey(a, b));
    }

    // ====== 勝敗ログ（同率ブロック内に「勝敗確定ペア」を入れないため） ======
    // 有向辺 winner -> loser を記録（soft tie では記録しない）
    let winAdj = []; // winAdj[winner] = [loser, ...]
    let reachMemo = new Map(); // "a|b" => boolean

    function initWinAdj(n) {
        winAdj = Array.from({ length: n }, () => []);
        reachMemo.clear();
    }

    function addWin(winner, loser) {
        if (winner == null || loser == null) return;
        if (winner < 0 || loser < 0) return;
        if (winner === loser) return;
        winAdj[winner].push(loser);
        reachMemo.clear(); // キャッシュ無効化
    }

    function canReach(a, b) {
        // a -> ... -> b があるか（DFS）
        const key = `${a}|${b}`;
        if (reachMemo.has(key)) return reachMemo.get(key);

        const seen = new Set();
        const stack = [a];
        while (stack.length) {
            const cur = stack.pop();
            if (cur === b) {
                reachMemo.set(key, true);
                return true;
            }
            if (seen.has(cur)) continue;
            seen.add(cur);
            const next = winAdj[cur] || [];
            for (let i = 0; i < next.length; i++) stack.push(next[i]);
        }
        reachMemo.set(key, false);
        return false;
    }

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
                // soft tie & win log もUndo対象にする
                softTieArr: Array.from(softTieSet),
                winAdj,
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

        softTieSet = new Set(s.softTieArr || []);
        winAdj = s.winAdj || [];
        reachMemo.clear();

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

        // soft tie / 勝敗ログ初期化
        softTieSet = new Set();
        initWinAdj(namMember.length);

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

        // ★equalは使わない（全 -1）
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

        if (flag < 0) {
            // 左を選んだ：勝敗ログを残す
            addWin(leftIdx(), rightIdx());
            pushLeft();
        } else if (flag > 0) {
            // 右を選んだ：勝敗ログを残す
            addWin(rightIdx(), leftIdx());
            pushRight();
        } else {
            // ★T：選べない（soft tie）
            // 同率確定ではないので勝敗ログは残さない
            const a = leftIdx();
            const b = rightIdx();
            addSoftTie(a, b);

            // ソート手順を進めるための“仮”：
            // いつも左（もしくは右）を勝ちとして進める
            if (SOFT_TIE_DEFAULT_WINNER === "right") pushRight();
            else pushLeft();
        }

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

    // ====== Result helpers ======

    // HTMLに入れる文字は最低限エスケープ（曲名に<とか入っても壊れない）
    function escapeHtml(s) {
        return String(s)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;")
            .replaceAll("'", "&#039;");
    }

    // 同率ブロック内に「勝敗確定ペア」が存在するか？
    function groupHasConflict(group) {
        // group 内の任意の2点で a->b または b->a があれば conflict
        for (let i = 0; i < group.length; i++) {
            for (let j = i + 1; j < group.length; j++) {
                const a = group[i];
                const b = group[j];
                if (canReach(a, b) || canReach(b, a)) return true;
            }
        }
        return false;
    }

    // グループ同士をマージしたら conflict が起きるか？
    function mergeWouldConflict(g1, g2) {
        const merged = g1.concat(g2);
        return groupHasConflict(merged);
    }

    // soft tie を使って「読みやすい同率ブロック」を作る
    // ★下からマージする（これが A=B, B=C, A>C のとき B=C が残りやすいコツ）
    function buildSoftTieGroups(knownOrder) {
        // 初期：1曲1グループ
        const groups = knownOrder.map((idx) => [idx]);

        // 下から順に、隣接グループをマージできるならマージ
        for (let i = groups.length - 1; i >= 1; i--) {
            const upper = groups[i - 1];
            const lower = groups[i];

            // 境界（upperの末尾 と lowerの先頭）が soft tie で繋がっているならマージ候補
            const a = upper[upper.length - 1];
            const b = lower[0];

            if (!hasSoftTie(a, b)) continue;

            // マージ後に勝敗確定が同じブロック内に入るならNG
            if (mergeWouldConflict(upper, lower)) continue;

            // OK：マージ（upper に lower を吸収）
            upper.push(...lower);
            groups.splice(i, 1); // lower を削除
            // マージしたので、さらに上とマージできるかもしれない：i を据え置き相当で継続
            // （forループは i-- するので、ここは1つ戻した位置から再評価される）
        }

        return groups;
    }

    function showResult() {
        elBattleText.textContent = "Finished";
        elBattleSub.textContent = "100% sorted";
        elBar.style.width = "100%";

        const orderAll = lstMember[0] || [];
        const knownOrder = orderAll.filter((i) => !unknownFlags[i]);
        const unknown = unknownOrder.filter((v, i, a) => a.indexOf(v) === i);

        // soft tie で同率ブロック化
        const groups = buildSoftTieGroups(knownOrder);

        let html = `<div class="result">
  <h2>あなたのランキング（知ってる曲）</h2>`;

        if (!groups.length) {
            html += `<div class="muted">知ってる曲がありません</div>`;
        } else {
            html += `<table class="rank">`;

            let rank = 1;
            for (const g of groups) {
                const label = g.length >= 2 ? `同率${rank}位` : `${rank}位`;
                const names = g.map((idx) => namMember[idx]);

                html += `<tr>
  <td class="r">${label}</td>
  <td>${names.map((n) => `<div class="song">${escapeHtml(n)}</div>`).join("")}</td>
</tr>`;

                // ★B方式：同率がN曲なら順位をNぶん飛ばす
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

    // ====== Buttons ======
    elLeftBtn.onclick = () => sort(-1);
    elRightBtn.onclick = () => sort(1);

    // ★T：選べない（soft tie）
    elTieBtn.onclick = () => sort(0);

    elLeftUnknownBtn.onclick = () => {
        markUnknown(leftIdx());
        // 左は未聴なので右が勝ち（これは勝敗確定としてログを残してOK）
        addWin(rightIdx(), leftIdx());
        sort(1);
    };

    elRightUnknownBtn.onclick = () => {
        markUnknown(rightIdx());
        addWin(leftIdx(), rightIdx());
        sort(-1);
    };

    elBothUnknownBtn.onclick = () => {
        markUnknown(leftIdx());
        markUnknown(rightIdx());
        // 両方未聴は勝敗を作らない（soft tie扱いに近いが、ここは未聴なので結果ランキング外）
        sort(0);
    };

    elUndoBtn.onclick = undo;
    elResetBtn.onclick = () => location.reload();

    document.addEventListener("keydown", (e) => {
        if (e.key === "z" || e.key === "Z") undo();
        if (finishFlag) return;
        if (e.key === "ArrowLeft") sort(-1);
        if (e.key === "ArrowRight") sort(1);
        if (e.key === "t" || e.key === "T") sort(0); // ★T：選べない
    });

    window.addEventListener("load", init);
})();
