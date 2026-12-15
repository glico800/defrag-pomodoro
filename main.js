/* =========================================================
   デフラグ・ポモドーロ
   [デフラグ] を押したら、あとは眺めるだけ。
   作業用のデフラグ25分 → 休憩用のデフラグ5分 → … を自動で繰り返す
   （ポモドーロタイマー。なぜかデフラグとコラボしている）
   ・下の帯は休まず動くけど、進んだり戻ったりして全然進まない
   ・残り時間は正確……と思いきや、ときどき「5 年」とかに飛ぶ
   ・時間が来たら、どんなに赤が残っていても「デフラグが完了しました」
   ・[停止] で中断できるけど、中断すると最初からやり直し
   ・[一時停止] はなぜか押せない
   ========================================================= */
{
  // ---------- 設定 ----------
  const CELLS = 300;                  // 帯の中の縦線の本数（＝ディスクのマス数）
  // ポモドーロの段階。作業 → 休憩 → 作業 → … の順に繰り返す
  const PHASES = [
    { name: '作業', ms: 25 * 60 * 1000 }, // 作業用のデフラグ（25分）
    { name: '休憩', ms: 5 * 60 * 1000 },  // 休憩用のデフラグ（5分）
  ];
  const TICK_MS = 250;                // 画面（ステータス表示）を更新する間隔（ミリ秒）
  const BAR_MS = 800;                 // 帯を動かす間隔（ミリ秒）。小さいほどせわしない
  const GAIN = 0.25;                  // 1回のデフラグで減らす赤の割合（0.25＝最初の赤の4分の1だけ）

  // マスの状態。CSSのクラス名と同じにしてある
  const FRAG = 'frag';   // 断片化したファイル（赤）
  const CONT = 'cont';   // 連続したファイル（青）
  const FIXED = 'fixed'; // 移動できないファイル（緑）
  const FREE = 'free';   // 空き領域（白）

  // ときどき割り込んでくる、信用ならない残り時間
  // pct は、その残り時間に「それらしい」進捗。表示中は本当の進捗のかわりにこれを出す
  // （残りが長いほど進んでいない、短いほど終わりかけ）
  const SILLY_TIMES = [
    { text: '0 秒', pct: 99 },
    { text: '5 秒', pct: 99 },
    { text: '47 分', pct: 34 },
    { text: '3 時間', pct: 12 },
    { text: '12 時間', pct: 3 },
    { text: '2 日', pct: 0 },
    { text: '5 年', pct: 0 },
    { text: '1 世紀', pct: 0 },
  ];

  // ---------- 画面の部品 ----------
  const barBefore = document.getElementById('barBefore');
  const barAfter = document.getElementById('barAfter');
  const startBtn = document.getElementById('startBtn');
  const stopBtn = document.getElementById('stopBtn');
  const statusEl = document.getElementById('status');
  const volState = document.getElementById('volState');
  const dialog = document.getElementById('dialog');
  const dialogText = document.getElementById('dialogText');
  const dialogButtons = document.getElementById('dialogButtons');
  const okBtn = document.getElementById('okBtn');
  const closeBtn = document.getElementById('closeBtn');
  const appWindow = document.getElementById('appWindow');
  const desktopIcon = document.getElementById('desktopIcon');
  const phaseLabel = document.getElementById('phaseLabel');

  // ---------- 状態 ----------
  let disk = [];         // 今のディスク（CELLS個の状態の配列）
  let firstFrag = 0;     // デフラグ開始時の赤の数
  let startAt = 0;       // 今回のデフラグを始めた時刻
  let phase = 0;         // 今どの段階か（PHASES の何番目か）
  let timer = null;      // setInterval のID
  let paused = false;    // ダイアログ表示中は進めない
  let lastBarAt = 0;     // 最後に帯を動かした時刻
  let runId = 0;         // 停止したら増やす（古いダイアログの続きを無効にするため）
  // 残り時間の表示は「正しい時間 → 変な時間 → 計算中...」のループ
  let timeMode = 'real'; // 今の表示：'real'（正しい）/ 'silly'（変）/ 'calc'（計算中）
  let modeUntil = 0;     // 今の表示をいつまで続けるか
  let silly = null;      // 今出ている変な残り時間（SILLY_TIMES のどれか）
  let shownPct = 0;      // 画面に出しているパーセント（目標に向かってじわじわ動く）

  // 0以上 n未満のランダムな整数
  const rand = (n) => Math.floor(Math.random() * n);
  // a以上 b未満のランダムな数
  const between = (a, b) => a + Math.random() * (b - a);
  const countOf = (s) => disk.filter((x) => x === s).length;
  const indexesOf = (s) => disk.reduce((a, x, i) => (x === s ? a.concat(i) : a), []);
  const movable = (s) => s === FRAG || s === CONT; // 動かせるファイル（赤か青）か？

  // ---------- ディスクを作る ----------
  // 緑・白・赤・青をそれっぽい割合でばらまく
  function makeDisk() {
    const d = [];
    for (let i = 0; i < CELLS; i++) {
      const r = Math.random();
      if (r < 0.07) d.push(FIXED);
      else if (r < 0.30) d.push(FREE);
      else if (r < 0.62) d.push(FRAG);
      else d.push(CONT);
    }
    return d;
  }

  // ---------- 帯を描く ----------
  // 1マス＝<i>1個。最初に作っておいて、あとはクラス名だけ書き換える
  function buildBar(bar) {
    bar.innerHTML = '<i></i>'.repeat(CELLS);
  }
  // 帯を空っぽにする（デフラグ開始前は何も表示しない。本家と同じ）
  function clearBar(bar) {
    for (const c of bar.children) c.className = '';
  }
  function drawBar(bar, d) {
    const cells = bar.children;
    for (let i = 0; i < CELLS; i++) {
      if (cells[i].className !== d[i]) cells[i].className = d[i];
    }
  }

  // ---------- 進む：1手ぶんデフラグする ----------
  function forward() {
    // 左詰め：一番左の空きに、一番右のファイルを持ってくる
    const hole = disk.indexOf(FREE);
    let last = -1;
    for (let i = CELLS - 1; i > hole; i--) {
      if (movable(disk[i])) { last = i; break; }
    }
    const fragAt = disk.indexOf(FRAG);

    // 左詰めと赤直しを、だいたい交互にやる
    if (hole !== -1 && last !== -1 && (fragAt === -1 || Math.random() < 0.5)) {
      disk[hole] = CONT;   // 運ばれたファイルはきれいに並ぶ（青）
      disk[last] = FREE;
    } else if (fragAt !== -1) {
      disk[fragAt] = CONT;
    }
  }

  // ---------- 戻る：せっかく並べたのに散らかる ----------
  function backward() {
    const blues = indexesOf(CONT);
    if (!blues.length) return;
    const from = blues[rand(blues.length)];

    // 半分は、その場で赤くなる
    // もう半分は、右の方の空きに飛んでいって赤くなる（穴が空く）
    const frees = indexesOf(FREE).filter((i) => i > from);
    if (frees.length && Math.random() < 0.5) {
      disk[frees[rand(frees.length)]] = FRAG;
      disk[from] = FREE;
    } else {
      disk[from] = FRAG;
    }
  }

  // ---------- 進捗と残り時間 ----------
  // 本当の進捗＝経過時間の割合（残り時間とぴったり合う）
  // 帯の赤の量とは関係ない。帯はずっと「全然進まない」まま
  function progress(now) {
    const pct = Math.floor(((now - startAt) / PHASES[phase].ms) * 100);
    return Math.min(Math.max(pct, 0), 99); // 100%とは絶対に言わない
  }

  // 残り時間の文字。正しい時間 → 変な時間 → 計算中... をぐるぐる繰り返す
  function timeText(now) {
    // 今の表示の時間が終わったら、次の表示に切り替える
    if (now >= modeUntil) {
      if (timeMode === 'real') {
        // 正しい時間のあとは、変な時間を3〜4秒
        // （パーセントがじわじわ変な値に寄っていくのを見せるため、少し長め）
        timeMode = 'silly';
        silly = SILLY_TIMES[rand(SILLY_TIMES.length)];
        modeUntil = now + between(3000, 4000);
      } else if (timeMode === 'silly') {
        // 変な時間のあとは、計算中...を1〜2秒（言い訳タイム）
        timeMode = 'calc';
        modeUntil = now + between(1000, 2000);
      } else {
        // 計算中...のあとは、正しい時間を5〜10秒
        timeMode = 'real';
        modeUntil = now + between(5000, 10000);
      }
    }
    if (timeMode === 'silly') return silly.text;
    if (timeMode === 'calc') return '計算中...';

    // 正確な残り時間（ポモドーロタイマーとしてちゃんと使える）
    const [m, s] = realLeft(now);
    return `${m} 分 ${s} 秒`;
  }

  // 本当の残り時間を [分, 秒（2桁の文字）] で返す
  function realLeft(now) {
    const left = Math.max(0, Math.ceil((PHASES[phase].ms - (now - startAt)) / 1000));
    return [Math.floor(left / 60), String(left % 60).padStart(2, '0')];
  }

  // タブのタイトル。こっちは煩わしくないように、いつも正しい残り時間だけを出す
  // （別のタブで作業していても、残り時間がわかる）
  const APP_NAME = 'デフラグ・ポモドーロ';
  function drawTabTitle(now) {
    const [m, s] = realLeft(now);
    document.title = `${m}:${s} ${PHASES[phase].name} | ${APP_NAME}`;
  }

  function drawStatus(now) {
    const time = timeText(now); // 先に残り時間を決める（表示の切り替えもここで起きる）
    // 変な残り時間のときは、進捗もそれに話を合わせる
    const target = timeMode === 'silly' ? silly.pct : progress(now);

    // パーセントは一気に変えず、目標との差の4分の1ずつ近づける（最低1ずつ）
    // 0.25秒ごとなので、だいたい2〜3秒かけて変な値になり、同じくらいかけて戻る
    const diff = target - shownPct;
    if (diff !== 0) {
      const stepSize = Math.max(1, Math.round(Math.abs(diff) / 4));
      shownPct += Math.sign(diff) * Math.min(stepSize, Math.abs(diff));
    }
    statusEl.textContent = `(C:) デフラグ中...  ${shownPct} % 完了　完了まで ${time}`;
    drawTabTitle(now);
  }

  // ---------- ダイアログ ----------
  // 指定ミリ秒だけ出して、自動で閉じる
  // （後から別のダイアログが出たら、前のダイアログのタイマーでは閉じない）
  let dialogSeq = 0;
  function showDialog(text, ms) {
    const seq = ++dialogSeq;
    return new Promise((resolve) => {
      dialogText.textContent = text;
      dialogButtons.hidden = true;
      dialog.hidden = false;
      setTimeout(() => {
        if (seq === dialogSeq) dialog.hidden = true;
        resolve();
      }, ms);
    });
  }

  // OKボタン付きで出して、押されるまで閉じない（label でボタンの文字を変えられる）
  function showOkDialog(text, label = 'OK') {
    ++dialogSeq; // 前に出ていたダイアログのタイマーで閉じないようにする
    return new Promise((resolve) => {
      dialogText.textContent = text;
      okBtn.textContent = label;
      dialogButtons.hidden = false;
      dialog.hidden = false;
      okBtn.focus();
      okBtn.onclick = () => {
        dialog.hidden = true;
        dialogButtons.hidden = true;
        resolve();
      };
    });
  }

  // ---------- デフラグを1回ぶん始める ----------
  function beginRun() {
    firstFrag = countOf(FRAG);
    startAt = Date.now();
    timeMode = 'real';           // 始まりは正しい時間から
    shownPct = 0;
    modeUntil = startAt + between(5000, 10000);
    volState.textContent = 'デフラグ中'; // 状態欄は短く（スマホで改行させない）
    // 作業か休憩かは、ウィンドウのタイトルの後ろに出す（XPの「アプリ名 - 文書名」風）
    phaseLabel.textContent = ` - ${PHASES[phase].name}`;
    drawStatus(startAt);
  }

  // ---------- 時間が来たら「完了」と言い張って、次の段階へ ----------
  // 赤がどれだけ残っていても、時間が来たら必ず「完了しました」
  async function finishPhase() {
    paused = true;
    const myRun = runId;
    const next = (phase + 1) % PHASES.length;
    volState.textContent = 'デフラグ済み';
    statusEl.textContent = '(C:) デフラグが完了しました。';
    document.title = `デフラグ完了 | ${APP_NAME}`;
    await showDialog(
      `デフラグが完了しました: (C:)\n\n一部のファイルはデフラグできませんでした。\n${PHASES[next].name}用のデフラグを開始します。`,
      5000
    );
    if (myRun !== runId) return; // 途中で停止されていたら何もしない

    // 今の状態を「デフラグ前」にして、次の段階へ
    phase = next;
    drawBar(barBefore, disk);
    beginRun();
    paused = false;
  }

  // ---------- メインループ ----------
  function tick() {
    if (paused) return;
    const now = Date.now();
    const ratio = Math.min(1, (now - startAt) / PHASES[phase].ms);

    // 今このくらいまで赤が減っていてほしい、という目安
    // 時間いっぱいかけても、最初の赤の GAIN ぶんしか減らない（＝全然進まない）
    const goal = firstFrag * (1 - GAIN * ratio);
    const frag = countOf(FRAG);

    // 帯はゆったり動かす（BAR_MS ごとに1回だけ）
    if (now - lastBarAt >= BAR_MS) {
      lastBarAt = now;
      // 目安より赤が多ければ進みがち、少なければ戻りがち。
      // どちらにしても毎回どこかが動くので、ずっと何かしている感じは出る
      const pForward = frag > goal ? 0.7 : 0.3;
      const moves = 1 + rand(2); // 1回に1〜2マス動かす
      for (let k = 0; k < moves; k++) {
        if (Math.random() < pForward) forward();
        else backward();
      }
      drawBar(barAfter, disk);
    }
    drawStatus(now);

    if (ratio >= 1) finishPhase();
  }

  // ---------- 開始ボタン ----------
  startBtn.addEventListener('click', () => {
    if (timer) return;          // 二重起動しない
    phase = 0;                  // いつも作業から始める
    startBtn.disabled = true;
    stopBtn.disabled = false;   // 止めることはできる（ただし最初からになる）
    drawBar(barBefore, disk);   // 始まってはじめて帯が出る
    drawBar(barAfter, disk);
    beginRun();
    timer = setInterval(tick, TICK_MS);
  });

  // ---------- 停止ボタン ----------
  // 中断はできる。でも、やり直しは最初から。
  stopBtn.addEventListener('click', () => {
    clearInterval(timer);
    timer = null;
    runId++;                    // 進行中の「完了」演出があれば打ち切る
    paused = false;
    stopBtn.disabled = true;
    showOkDialog('デフラグを停止しました: (C:)\n\n次回は最初からやり直しになります。').then(reset);
    statusEl.textContent = '(C:) 停止しました。';
    document.title = APP_NAME;
    volState.textContent = '停止';
    phaseLabel.textContent = '';
  });

  // ---------- ウィンドウの閉じるボタン ----------
  // デフラグ中：閉じない。そのかわり全力で引き止められる（隠し要素。デフラグは止まらない）
  // デフラグしていないとき：ちゃんと閉じて、デスクトップのアイコンだけになる
  closeBtn.addEventListener('click', () => {
    if (!timer) {
      if (!dialog.hidden) return; // 「停止しました」が出ている間は閉じない（OKを先に押してもらう）
      appWindow.hidden = true;
      desktopIcon.hidden = false;
      return;
    }
    showOkDialog('閉じないで…🥺\n\nまだデフラグの途中なんです。\nもう少しだけ、見ていてください。', 'わかった');
  });

  // ---------- デスクトップのアイコン ----------
  // 本物はダブルクリックで開くけど、ややこしいのでクリック1回で開き直す
  desktopIcon.addEventListener('click', () => {
    desktopIcon.hidden = true;
    appWindow.hidden = false;
  });

  // ---------- 最初の状態に戻す ----------
  function reset() {
    disk = makeDisk();
    clearBar(barBefore);        // 開始前は帯を空っぽにしておく
    clearBar(barAfter);
    volState.textContent = '';  // まだ何もしていないので空欄
    statusEl.textContent = 'デフラグを開始するには [デフラグ] をクリックしてください。';
    startBtn.disabled = false;
  }

  // ---------- 初期表示 ----------
  buildBar(barBefore);
  buildBar(barAfter);
  reset();
}
