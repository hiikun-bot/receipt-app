// レシート（細長い紙）を、画面の中の「帯」として見つける。
// 名刺アプリの「四すみを探す」方式とは別のやり方。左右2本の長いふちをたどり、
// 上のはし・下のはしが画面の中に見えているかを返す。
// 画面なしで動く（Node でもテストできる）。OpenCV は使わない。
//
// 前提: 紙は下地より明るい（こげ茶の木の机・黒っぽい下敷きなど、紙より暗い物の上に置く）。紙はだいたい縦向き。
// 入力は小さな写し（長い辺 640px ほど）でよい。
//
// 手順:
//   1) 明るさと色の濃さから「白い紙らしい所」を決める（明るさの分け目は、大津の方法）。
//   2) 行ごとに、紙の続いている区間を出す（文字で途切れる短いすきまは、つなぐ）。
//      区間の外側に「紙より暗いが、分け目より明るい所」（机に映った光・となりの明るい物）がくっついている行は、
//      明るさの段差の所で切った区間も、候補として持つ（紙にかかった、ふちのはっきりした影でも、同じ段差ができる）。
//   3) まんなかに近い行から、上と下へ、同じ帯をたどる。幅や位置が急に変わる行は「隠れている」とみて飛ばす。
//      切った候補がある行では、辺ごとに、紙のふちに近いほうを採る。
//      たどり始めるのは、切った区間のほうが幅がそろう・画面の中に収まるなら、切った区間から。
//      片方を切りそろえた行が残ったときは、ほかの行からもたどってみて、いまの帯を含む、もっと広い帯が、
//      もっと多くの行で「紙のふち」に合うなら、そちらを採る（影のふちで切って、紙の一部だけを帯にしない）。
//      たどり始めた行のほうが、細すぎたときも、同じ形になる（その行だけ、字のすぐ横で切れた・指の行だった。ほかの行は、どれも、切りそろえた行になる）。
//      切りそろえた行のほうが多く、切りそろえる前のふちが、1本のまっすぐな線に乗るときは、切りそろえる前の区間からも、たどってみる
//      （紙のふちは、まっすぐ。机に映った光のふちは、でこぼこなので、光まで帯に入れない）。
//      切りそろえた側に続いているのが「帯より明るい物」だったときは、明るいほうから、たどり直す（光だけの所を、帯にしない）。
//      飛ばす行が続きすぎたら、そこを紙のはしとする。
//      帯の中が黒いかたまり（太い字・ロゴ・バーコード・はんこ）でとぎれている行は、左右に紙が見えていればつなぐ。
//      ただし、その上と下に、とぎれの無い行があるときだけ（はしまで続くとぎれは、指などが横切っているとみる）。
//      横から指がかかって片方のふちが隠れた行は、もう片方のふちが「紙のふち」の上にあれば、紙の続きとみる
//      （見えている幅が4割より細い行は別。そこは「隠れている」）。
//      片方のふちだけが外へ出ている行（紙と同じくらい明るい、机の反射・となりの物が、くっついている行）は、
//      出ている側を「紙のふち」の位置に切りそろえて、紙の続きとみる（紙そのものは見えているので、「隠れている」に数えない）。
//   4) たどれた行の左右のふちに、まっすぐな線を当てる（外れた行は除く）。
//   5) はしの形を見る。紙がまっすぐ終わっていて、その先に紙が見えていなければ「見えた」。
//      指などで途切れているだけ（線が曲がる・その先に紙が続いている）なら「隠れている」。
//   6) 線から大きく外れた行を「へこみ・出っぱり」と数える。傾いた紙で、はしの線にななめに切られる行は数えない。
//   7) 折れ・反りで、ふちが曲がっている紙は、左右のふちを、なめらかな曲線でも追う（curveL・curveR。幅そろえ用）。
//      折れ・反りのふちは、なだらかに動く。指や物がかかった所は、急に内側へへこむ。
//      そこで「1行あたり、決まった量までしか動かない線のうち、いちばん外側を通るもの」を曲線にする（へこみは、またいで通る）。
//      どの行でも、線とほとんど同じなら、まっすぐな紙とみて、曲線は作らない（null）。
//   8) 折れ目・影の先に、紙が続いていないかを確かめる（extendPastShade）。
//      折れた紙の、折れ目の先の面は、光に背を向けると、机との分け目（1 の大津の分け目）より暗く写ることがある。
//      そのままだと、折れ目を「紙のはし」とみて、その先を切り落とす（案内も出ない）。
//      そこで、はしの先を1行ずつ見て、「すぐ外の机よりは明るく、左右のふちが、帯のふちの続きにある行」が続いていれば、
//      紙の続きとみて、紙らしい所（1 の mask）に足し、2〜7 を、もう一度たどる。もとの帯を含む帯になったときだけ、乗りかえる。
//      片方のふちしか見えない行は、ななめのはし（かどの先）か、もう片方のふちが机と同じ明るさの所。見えるほうから、紙の明るさの所だけを足す。
//      見えるほうのふちも、うすい行（影の面が、片側の机と同じ明るさになった紙）は、すぐ前の行と明るさが同じで、見えないほうの内側も紙の明るさで、
//      あいだが平らなときだけ、つなぎとして受け入れる（それだけでは「紙が続いている」証拠にしない＝下の「暗い紙の行」には、数えない）。
//      紙が、画面の左右のふちに近いときは、最初の行の、さがす幅を、ふちの外の机を比べる帯が、画面に収まる分まで、せばめる（続きを、さがせるように）。
//      最初の行は、さがす幅が広い（線の続きから、幅の 7% まで）。折れ目が、ななめに写っていると（紙が、数度、回っている）、
//      折れ目（明るい面と、暗い面の境）が、紙のふちのすぐ内側を横切る行があり、その行で、いちばん強い段差は、折れ目のほうになる。
//      折れ目を「ふち」に採ると、次の行からは追えず（折れ目の段差は、1行ごとに、横へ大きく動く）、本当のふち（暗い面と、机の境）も見失う。
//      そこで、最初の行でふちに採る段差には、「紙のふちらしく、次の何行か（EXT_KEEP_ROWS）にも、同じ所に続いていること」を求める（findEdgeFirst）。
//      いちばん強い段差が、そうなら、今までと同じ答え。そうでないときだけ、それより外側（机の側）の段差の山を、強い順にさがす（無ければ、今までと同じ答え）。
//      外側だけに限るのは、折れ目は紙の中にあって、本当のふちは、その外側だから（内側の山まで採ると、紙のかどの所で、机に映った光のふちに乗ることがあった）。
//      足すのは、「机との分け目より暗い、平らな紙の行」が、何行か（EXT_MIN_ROWS）あったときだけ。無ければ、何も足さない（＝今までと同じ結果）。
//      （紙のはしのすぐ先の机が、3〜4行だけ、少し明るく見えることがある。それだけでは、紙の続きとみない）
//      その行に数えるのは、ふちのあいだの、ほとんどが紙の明るさで（影の中の紙は、平ら）、左右の明るさが、そろっている行。
//      机の木目のすじ（ふちのあいだが、まだら）・ななめのはしの先の机（片方だけ明るい）は、数えない。
//      紙のはしの先に、紙の幅と同じくらいの広さの「机に映った光」があると、暗い紙の続きに見える。そこで、数える行には、もう3つ求める:
//        ・ふちのあいだが、なめらか（EXT_ROUGH。影の中の紙は、なめらか。机に映った光は、木目や傷で、ざらついている）
//        ・色が、明るい所の紙と、大きくは違わない（EXT_TINT。影の中の紙は、まわりの色が、少し映るだけ。木の机に映った光は、茶色い）
//        ・見えているふちが、帯のふちの線の続きの近くにある（EXT_DRIFT。光の、ななめのふちは、追っていくと、線の続きから離れていく）
//      どれも「数えない」ほうへ倒すだけ（数えなければ、何も足さない＝今までと同じ結果）。
//      続きの終わりを「紙のはし」と言ってよいかも、確かめる。片方のふちが、机と見分けられない行があったとき・
//      続きが終わった先にも「外より内が、少し明るい」行が続いているときは、「見えた」とは言わない（その先にも、紙が続いているかもしれない → 案内が出る）。

export const BAND_DEFAULTS = {
  SAT_MAX: 70,       // これより色が濃い所は、白い紙とみなさない（いちばん強い色 − いちばん弱い色）
  MIN_SEP: 35,       // 紙と下地の明るさの差が、これより小さいと見つけられない
  GAP_FRAC: 0.07,    // 行の中の「紙のとぎれ」（文字など）を、画面の幅の何割までつなぐか
  MIN_W_FRAC: 0.12,  // 帯の幅の下限（画面の幅に対して）
  SKIP_FRAC: 0.06,   // 指などで隠れた行を、画面の高さの何割まで飛ばしてつなぐか
  SEED_TIGHT: 0.03,  // たどり始める行は、まず「幅が、よくある幅の ±3%」の行からさがす（中がとぎれた行を選ばないため）
  MERGE_TOL: 0.04,   // 紙の中のとぎれをつなぐとき、区間が紙のふちから、幅の何割まではみ出してよいか
  ANCHOR_MIN_W: 0.4, // 紙の幅の何割が見えていれば、その行を紙の続きとみるか（横から指がかかった行。これより細い行は「隠れている」）
  REF_WIDEN: 0.25,   // 「紙のふち」の幅が、画面の高さいっぱいで、何割まで変わってよいか（遠近で幅が変わる分。指のへこみには、ついていかない）
  EDGE_MARGIN: 0.02, // はしが「画面の中に見えている」とみなす、画面のふちからの余白
  END_FRAC: 0.7,     // はしの列のうち、まっすぐな線に乗っている割合が、これ以上なら「はしが見えた」
  END_ANGLE: 25,     // はしの線が、帯に直角な向きから、何度までずれてよいか
  END_BEYOND: 0.7,   // はしの先（幅のこの割合まで）に、紙がまだ見えていないかを調べる（太い指が横切っているだけ、を見分ける）
  END_CONT_MAX: 0.1, // はしの先に紙が見えている列が、この割合を超えたら「はし」とみなさない
  END_SOLID: 4,      // はしをさがすとき、たてにこの画素数つづく所だけを、紙とみる（机の木目の、細い光の粒・すじを、紙のはしとみない）
  END_STEP_FULL: 2,  // はしの近くの明るさの段差を「紙のはし」とみるのは、その外側に、幅いっぱいに紙が見えている行が、この数までのときだけ（折れ目の先の影では、切らない）
  DENT_FRAC: 0.05,   // ふちが線から、幅の何割より大きく外れた行を「へこみ・出っぱり」と数えるか
  MIN_LEN_FRAC: 0.5, // 帯の長さの下限（幅に対して）。これより短い帯は、紙とみなさない
  MIN_LEN_WHOLE: 0.2, // 上と下のはしが両方見えている（1枚に全体が入った）紙は、ここまで短くてよい（横長の領収書・小さい紙）
  MIN_LEN_H: 0.08,   // 帯の長さの下限（画面の高さに対して）
  SIDEWAYS_FRAC: 0.6, // 左右がはみ出していて、長さが幅のこの割合より短い紙は「横向きに置いた長いレシート」とみる
  STEP_REL: 0.1,     // 机の反射などと紙の境目とみなす、明るさの段差（内側の明るさに対する割合）
  STEP_MIN: 14,      // その段差の下限（明るさ）
  STEP_OUT: 6,       // 段差の外側に、明るい所がこの幅（px）より続いているときだけ、切る（ぼけた紙のふちは、2〜3px。そこでは切らない）
  CUT_SPREAD: 0.7,   // 切った区間の幅のばらつきが、切らない区間のばらつきのこの割合より小さいとき、切った区間からたどり始める
  CUT_IN_MIN: 0.3,   // 切らないと左右がはみ出して見えるとき、切って画面の中に収まる行が、この割合より多ければ、そこからたどり始める
  WIDE_LOOSE_MAX: 0.04, // もっと広い帯に乗りかえる条件: へこんだ行が、この割合より少ない（どの行でも、幅いっぱいに紙が見えている）
  WIDE_MATCH_MIN: 0.2,  // 同じく: ふちが「紙のふち」に合った行が、この割合より多い
  UNDER_MIN: 0.02,   // 帯のとなりに「帯より明るい物」が続いている行が、画面の高さのこの割合より多ければ、明るいほうから、たどり直す
  RESEED_LINE: 1.5,  // たどり始めが細すぎたとみて、たどり直すのは、切りそろえる前のふちが、1本の線から、まんなかの行で、この画素より外れていないときだけ（紙のふちは、まっすぐ。机に映った光のふちは、でこぼこ）
  UNDER_MATCH_MIN: 0.3, // たどり直した帯に乗りかえるのは、ふちの合う行が、いまの帯のこの割合より多いときだけ
  CURVE_SLOPE: 0.25, // ふちの曲線が、まっすぐな線から、1行あたり何 px まで動いてよいか（折れ・反りは、なだらか。指のへこみは、急）
  CURVE_MAX: 0.15,   // ふちの曲線が、まっすぐな線から、幅の何割まで離れてよいか（これより先へは、ついていかない）
  CURVE_MIN: 0.01,   // 曲線と線の差が、どの行でも、幅のこの割合（と 2px）より小さければ、まっすぐな紙とみる（曲線を作らない）
  CURVE_MED: 3,      // 曲線を作る前に、1行だけ飛び出した値をならす幅（前後この行数の、まんなかの値を採る）
  CURVE_SMOOTH: 4,   // 曲線の角を丸める幅（前後この行数の平均）
  EXT_MIN_ROWS: 5,     // 折れ目・影の先に、紙が続いているとみる行数の下限（机との分け目より暗い、平らな紙の行が、これだけあったとき）。
                       // 3 だと、紙のはしのすぐ先の、机の少し明るい所（木の机の、3〜4行）を、暗い紙の続きとみることがあった（届いた写しを動かした 2,640場面のうち 14。むだな「紙のはしが隠れています」）
  EXT_BACK: 8,         // 続きをさがし始める所（はしから、この行数だけ内側。はしの手前で、だんだん暗くなる紙の、ぎざぎざをならす）
  EXT_RATIO: 1.15,     // その行の紙（ふちのすぐ内側）が、すぐ外の机の、何倍より明るければ「紙が続いている」とみるか
  EXT_STEP: 10,        // 同じく、明るさの差の下限
  EXT_RATIO1: 1.3,     // 片方のふちしか見えない行（ななめのはし・もう片方は机と同じ明るさ）では、見えるほうに、この倍率を求める
  EXT_TOL0: 0.07,      // 最初の行で、ふちが、線の続きから、幅の何割までずれてよいか
  EXT_TOL: 0.012,      // 次の行からは、前の行のふちから、幅の何割までずれてよいか（1行ごと。紙のふちは、1行で 1px も動かない。ななめのはしは、1行で何 px も動く）
  EXT_GAP: 3,          // 続いていない行が、この数までなら、飛ばしてつなぐ
  EXT_MIN_LEVEL: 0.3,  // 続きの紙の明るさは、明るい所の紙の、この割合より上（まっ暗な所は、紙とみない）
  EXT_WIDTH: 0.2,      // 続きの紙の幅は、帯の幅から、この割合までの違い
  EXT_FILL: 0.35,      // 続きの行は、ふちのあいだの、この割合より多くが、紙の明るさ（字の多い行でも、3〜4割は紙）
  EXT_STEADY: 0.12,    // 「机との分け目より暗い紙の行」に数えるのは、前の行と、明るさが、この割合までしか違わない行（紙のはしの、ぼけた数行は、1行ごとに大きく変わるので、数えない）
  EXT_EVEN: 0.8,       // 「机との分け目より暗い紙の行」に数えるのは、左右の紙の明るさが、そろっている行だけ（暗いほうが、明るいほうの、この割合より上。ななめのはしの先は、片方が紙・もう片方が机）
  EXT_DARK_FILL: 0.8,  // 同じく、ふちのあいだの、この割合より多くが、紙の明るさの行だけ（影の中の紙は、平ら。机の木目のすじは、半分ほどしか、分け目を超えない）
  EXT_ROUGH: 0.045,    // 同じく、ふちのあいだが、なめらかな行だけ（となりあう3画素ずつの平均の差の、まんなかの値が、その行の紙の明るさの、この割合まで。影の中の紙は、作りもので 4% より下・届いた写しで 1% より下。木の机に映った光は、届いた写しで 6〜12%）
  EXT_TINT: 0.15,      // 同じく、色が、明るい所の紙と、大きくは違わない行だけ（色の濃さ÷明るさ、の違いが、ここまで。影の中の紙は、まわりの色が少し映るだけ＝届いた写しで +0.08。木の机に映った光は、茶色い＝届いた写しで +0.25 ほど。光の強い所は +0.1 まで下がる）
  EXT_DRIFT: 0.2,      // 同じく、見えているふちが、帯のふちの線の続きから、幅の、この割合までしか離れていない行だけ（折れ目の先の面の、紙のふちは、線の続きの近くにある＝作りものの場面で、ほとんどは 9% まで・いちばん大きくて 14%。机に映った光の、ななめのふちは、追っていくと、少しずつ離れていく＝作りものの場面で 15〜35%）
  EXT_OPEN_ROWS: 2,    // 片方のふちが、机と見分けられない行が、この数あったら、そのはしは「見えた」と言わない
  EXT_FAINT: 1.1,      // 続きが終わった先の行で、内が、すぐ外の、この倍率より明るければ「まだ、紙が続いているかもしれない」とみる（EXT_GAP 行つづいたら、そのはしは「見えた」と言わない）
  EXT_FAINT_STEP: 8,   // 同じく、明るさの差の下限
  EXT_KEEP_ROWS: 3,    // 続きをさがす最初の行で、ふちに採る段差は、次のこの行数、同じ所に続いていること（ななめに写った折れ目の段差は、1行ごとに、横へ大きく動く。0 にすると、確かめない＝いちばん強い段差を採る）
};

/** RGBA から、明るさ（0〜255）と色の濃さ（max−min）を作る */
export function toGraySat(rgba, w, h) {
  const n = w * h;
  const gray = new Uint8Array(n), sat = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
    gray[i] = (r * 77 + g * 150 + b * 29) >> 8;
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    sat[i] = mx - mn;
  }
  return { gray, sat };
}

/** 大津の方法で、明るさの分け目を決める */
export function otsu(gray) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]] += 1;
  const total = gray.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v];
  let wB = 0, sumB = 0, best = -1, thr = 127;
  for (let v = 0; v < 256; v++) {
    wB += hist[v];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += v * hist[v];
    const mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; thr = v; }
  }
  return thr;
}

/**
 * 明るさの段差が、紙と、その外にくっついた「紙より暗い所」の境目か
 * （inner: すぐ内の明るさ／outer: すぐ外の明るさ／far: そこより外の、いちばん明るい所）。
 * すぐ外は、暗くてもよい（紙のふちの下の影をはさんで、その外に、机に映った光があることがある）
 */
function stepCut(inner, outer, far, o) {
  return inner - outer >= o.STEP_MIN && inner - outer >= inner * o.STEP_REL && far <= inner * (1 - o.STEP_REL * 0.5);
}

/**
 * 区間 [s, e] の外側に「紙より暗いが、分け目より明るい所」（机に映った光・となりの明るい物）がくっついているとき、
 * 明るさの段差の所で切った区間を返す。切る所が無ければ null。
 * 切るのは、次の3つがそろった所（いちばん内側のもの）。
 *   ・すぐ外の3画素より、すぐ内の3画素のほうが、はっきり明るい（急な段差。影のふちのような、なだらかな変化では切らない）
 *   ・その外に、区間が STEP_OUT より広く続いている（ぼけた紙のふちの、2〜3px の中間の明るさでは切らない）
 *   ・そこより外には、内側の明るさに届く所が無い（紙の中の、うすい色の帯・太い字の横では切らない）
 */
function trimRun(gray, row, s, e, o) {
  if (e - s < o.STEP_OUT + 3) return null;
  const cutAt = (inner, outer, far) => stepCut(inner, outer, far, o);
  const max3 = (i) => { const a = gray[i], b = gray[i + 1], c = gray[i + 2]; return a > b ? (a > c ? a : c) : (b > c ? b : c); };
  // 外側の明るさが「区間のいちばん明るい所の 95%」を超えたら、その内側では、もう切れない（3つめの条件が成り立たない）。
  // そこで調べるのをやめる（結果は変わらない。黒い下敷きの上の紙は、はしの数画素で終わる）
  let mx = 0;
  for (let i = row + s, end = row + e; i <= end; i++) if (gray[i] > mx) mx = gray[i];
  const stop = mx * (1 - o.STEP_REL * 0.5);
  let ns = s, ne = e, far = 0;
  for (let x = s; x + 2 <= e; x++) {
    if (x - s >= o.STEP_OUT && cutAt(max3(row + x), max3(row + x - 3), far)) ns = x;
    if (gray[row + x] > far) { far = gray[row + x]; if (far > stop) break; }
  }
  far = 0;
  for (let x = e; x - 2 >= s; x--) {
    if (e - x >= o.STEP_OUT && cutAt(max3(row + x - 2), max3(row + x + 1), far)) ne = x;
    if (gray[row + x] > far) { far = gray[row + x]; if (far > stop) break; }
  }
  return (ns === s && ne === e) || ne - ns < 2 ? null : [ns, ne];
}

/** 並べた数の、まんなか半分の広がり（四分位の幅）を、まんなかの値で割ったもの */
function spreadOf(arr) {
  if (arr.length < 4) return 0;
  const a = Array.from(arr).sort((x, y) => x - y);
  const q = (f) => a[Math.min(a.length - 1, Math.floor(a.length * f))];
  return (q(0.75) - q(0.25)) / Math.max(1, q(0.5));
}

function median(arr) {
  if (!arr.length) return 0;
  const a = Array.from(arr).sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** x = a*y + b を当てる。外れた点を除いて、もう一度当てる（2回） */
function fitLine(ys, xs) {
  let idx = ys.map((_, i) => i);
  let a = 0, b = 0;
  for (let iter = 0; iter < 3; iter++) {
    const n = idx.length;
    if (n < 2) break;
    let sy = 0, sx = 0, syy = 0, sxy = 0;
    for (const i of idx) { sy += ys[i]; sx += xs[i]; syy += ys[i] * ys[i]; sxy += ys[i] * xs[i]; }
    const den = n * syy - sy * sy;
    a = den ? (n * sxy - sy * sx) / den : 0;
    b = (sx - a * sy) / n;
    const res = idx.map((i) => Math.abs(xs[i] - (a * ys[i] + b)));
    const mad = median(res) || 0.5;
    const keep = idx.filter((_, k) => res[k] <= Math.max(1.5, 2.5 * mad * 1.4826));
    if (keep.length === idx.length || keep.length < Math.max(4, n * 0.5)) break;
    idx = keep;
  }
  return { a, b };
}

/**
 * はし（上: dir=-1／下: dir=+1）の形を見る。
 * 帯の中の列ごとに、外側から内側へ歩いて、最初に紙に当たる行を集める。それが1本のまっすぐな線に乗っていれば、紙のはし。
 * 指で隠れているときは、線が曲がる。
 * はしの先に紙がまだ見えている列が多いときも、はしではない（指や物が横切っているだけで、紙はその先へ続いている）。
 * はしの外が「紙より暗いが、分け目より明るい所」（机に映った光など）の列は、明るさの段差の所を、紙のはしとみる。
 * ただし、段差の外側に「幅いっぱいに紙が見えている行」（full）が続いているときは、そこは紙の中（折れ目の先の影など）なので、切らない。
 * 机の木目の光のような、細い粒・すじ（たてに END_SOLID 画素より短い）は、紙とみない。
 * @returns {{ kind: 'seen'|'covered', frac: number, line: {a:number,b:number}|null }}  line は y = a*x + b
 */
function endShape(gray, mask, w, h, left, right, yEnd, dir, widthPx, o, full = null) {
  const span = Math.max(8, Math.round(widthPx * 0.35));
  const far = Math.max(span, Math.round(widthPx * o.END_BEYOND));
  const axis = (left.a + right.a) / 2; // 帯の向き（y が1進むと、x がどれだけ進むか）
  const xl = left.a * yEnd + left.b, xr = right.a * yEnd + right.b;
  const x0 = Math.max(0, Math.ceil(xl + (xr - xl) * 0.08)), x1 = Math.min(w - 1, Math.floor(xr - (xr - xl) * 0.08));
  const xs = [], ys = [];
  let cols = 0, cont = 0;
  for (let x = x0; x <= x1; x++) {
    cols += 1;
    let hitY = -1, hitK = 0;
    for (let k = span; k >= -span; k--) {
      const y = yEnd + dir * k;
      if (y < 0 || y >= h) continue;
      if (!mask[y * w + x]) continue;
      // 内側へ、たてに続いているか（細い粒・すじは、飛ばす）
      let solid = true;
      for (let j = 1; j < o.END_SOLID; j++) {
        const yy = y - dir * j;
        if (yy < 0 || yy >= h || !mask[yy * w + x]) { solid = false; break; }
      }
      if (solid) { hitY = y; hitK = k; break; }
    }
    // 当たった所から内側へ歩いて、明るさの段差（机の反射などと、紙の境目）があれば、そこを紙のはしとみる
    let paperV = 0; // 段差があった列の、紙の明るさ
    if (hitY >= 0) {
      let farV = 0, fullOut = 0; // fullOut: ここより外側に通った「幅いっぱいに紙が見えている行」の数
      for (let k = hitK; k >= -span; k--) {
        const y = yEnd + dir * k;
        if (y - dir * 2 < 0 || y - dir * 2 >= h || !mask[y * w + x]) break;
        if (hitK - k >= o.STEP_OUT && fullOut <= o.END_STEP_FULL) {
          const i = y * w + x, st = dir * w;
          const inner = Math.max(gray[i], gray[i - st], gray[i - 2 * st]);
          const outer = Math.max(gray[i + st], gray[i + 2 * st], gray[i + 3 * st]);
          if (stepCut(inner, outer, farV, o)) { hitY = y; hitK = k; paperV = inner; }
        }
        if (gray[y * w + x] > farV) farV = gray[y * w + x];
        if (full && full[y]) fullOut += 1;
      }
    }
    // いちばん外でも紙 → この列は、紙がまだ続いている
    if (hitY >= 0 && (hitK === span || hitY === 0 || hitY === h - 1)) { cont += 1; continue; }
    // もっと先（帯の向きに沿って）に、紙が見えていないか。太い指や物が横切っているときは、その先に紙がある
    // （はしの外が机の反射だった列は、紙と同じくらい明るい所だけを、紙とみる）
    // （細い粒・すじは、数えない。たてに END_SOLID 画素つづく所だけ）
    let beyond = 0, runB = 0;
    for (let k = span + 1; k <= far && beyond < o.END_SOLID; k++) {
      const y = yEnd + dir * k;
      if (y < 0 || y >= h) break;
      const xx = Math.round(x + axis * dir * k);
      if (xx >= 0 && xx < w && mask[y * w + xx] && gray[y * w + xx] > paperV * (1 - o.STEP_REL * 0.5)) { runB += 1; if (runB > beyond) beyond = runB; } else runB = 0;
    }
    if (beyond >= o.END_SOLID) { cont += 1; continue; }
    if (hitY < 0) continue;
    xs.push(x); ys.push(hitY);
  }
  if (cols < 6 || xs.length < 6 || cont > cols * o.END_CONT_MAX) return { kind: 'covered', frac: 0, line: null };
  const line = fitLine(xs, ys); // y = a*x + b
  const tol = Math.max(1.5, widthPx * 0.015);
  let inl = 0;
  for (let i = 0; i < xs.length; i++) if (Math.abs(ys[i] - (line.a * xs[i] + line.b)) <= tol) inl += 1;
  const frac = inl / cols;
  const off = Math.abs(Math.atan(line.a) + Math.atan(axis)) * 180 / Math.PI; // 帯に直角な線の傾きは -axis
  const ok = frac >= o.END_FRAC && off <= o.END_ANGLE;
  return { kind: ok ? 'seen' : 'covered', frac, line: ok ? line : null };
}

/**
 * 帯を見つける。
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @returns {{
 *   found: boolean, why?: string,
 *   left?: {a:number,b:number}, right?: {a:number,b:number},  // x = a*y + b
 *   yTop?: number, yBottom?: number,
 *   topSeen?: boolean, bottomSeen?: boolean,                  // 紙の上のはし・下のはしが、画面の中に見えているか
 *   topKind?: 'seen'|'out'|'covered', bottomKind?: 'seen'|'out'|'covered', // out: 画面の外へ続く／covered: 何かに隠れている
 *   topEnd?: {a:number,b:number}|null, bottomEnd?: {a:number,b:number}|null, // はしの線（y = a*x + b）
 *   sideClipped?: boolean,                                    // 左右が画面からはみ出している
 *   sideways?: boolean,                                       // 長いレシートを、横向きに置いているようだ
 *   widthPx?: number, lengthPx?: number, tiltDeg?: number, sep?: number,
 *   hiddenRows?: number,                                      // 帯がとぎれて、飛ばしてつないだ行の数
 *   bulgeRows?: number,                                       // 片方のふちが外へ出ていて、紙のふちの位置に切りそろえた行の数（机の反射・となりの物）
 *   dentRows?: number,                                        // ふちが大きくへこんだ・出っぱった行の数（指など）
 *   rowsL?: Float32Array, rowsR?: Float32Array,              // yTop〜yBottom の行ごとの左右のふち
 *   curveL?: Float32Array|null, curveR?: Float32Array|null,  // 折れ・反りで曲がったふち（行ごとの位置。まっすぐな紙は null）
 *   extRows?: number                                         // 折れ目・影の先に、紙の続きとして足した行の数（足していなければ、無い）
 * }}
 */
export function detectBand(rgba, w, h, opts = {}) {
  const o = { ...BAND_DEFAULTS, ...opts };
  const { gray, sat } = toGraySat(rgba, w, h);
  const thr = otsu(gray);

  // 1) 白い紙らしい所
  const mask = new Uint8Array(w * h);
  let nP = 0, sP = 0, sB = 0;
  for (let i = 0; i < w * h; i++) {
    if (gray[i] > thr && sat[i] < o.SAT_MAX) { mask[i] = 1; nP += 1; sP += gray[i]; } else sB += gray[i];
  }
  const fracP = nP / (w * h);
  if (fracP < 0.02) return { found: false, why: 'no_paper' };
  if (fracP > 0.92) return { found: false, why: 'bright_bg' };
  const sep = sP / nP - sB / (w * h - nP);
  if (sep < o.MIN_SEP) return { found: false, why: 'low_contrast', sep };

  // あとから足した行（折れ目・影の先に続く紙。下の 8）。その行は「幅いっぱいに紙が見えている行」として扱う
  const forced = new Uint8Array(h);
  const core = () => {
  // 2) 行ごとの、紙の続いている区間（短いすきまはつなぐ）
  const G = Math.max(4, Math.round(w * o.GAP_FRAC));
  const minW = Math.max(8, Math.round(w * o.MIN_W_FRAC));
  const runs = new Array(h);
  const longest = new Float32Array(h);
  // 切った候補（trimRun）。cuts[y][i] は、runs[y][i] を切ったもの（切る所が無ければ null）。longCut は、切ったときのいちばん長い区間。
  // longIn は、そのうち、画面の左右のふちに届いていないもの（紙が画面の中に収まっているなら、こちら）
  // longClean は、切る所が1つも無く、画面のふちにも届いていない行の、いちばん長い区間（光も影もかかっていない行）
  const cuts = new Array(h);
  const longCut = new Float32Array(h), longIn = new Float32Array(h), longClean = new Float32Array(h);
  const atEdge = (a, b) => a <= 1 || b >= w - 2;
  let nCut = 0, nTouch = 0;
  for (let y = 0; y < h; y++) {
    const list = [];
    let start = -1, last = -1;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (!mask[row + x]) continue;
      if (start < 0) { start = x; last = x; continue; }
      if (x - last - 1 > G) { list.push([start, last]); start = x; }
      last = x;
    }
    if (start >= 0) list.push([start, last]);
    runs[y] = list;
    let best = 0, bestCut = 0, bestIn = 0, bestTouch = false, any = null;
    for (let i = 0; i < list.length; i++) {
      const [s, e] = list[i];
      if (e - s + 1 > best) { best = e - s + 1; bestTouch = atEdge(s, e); }
      const c = trimRun(gray, row, s, e, o);
      if (c) { if (!any) any = new Array(list.length).fill(null); any[i] = c; }
      const cs = c ? c[0] : s, ce = c ? c[1] : e;
      if (ce - cs + 1 > bestCut) bestCut = ce - cs + 1;
      if (!atEdge(cs, ce) && ce - cs + 1 > bestIn) bestIn = ce - cs + 1;
    }
    longest[y] = best;
    longCut[y] = bestCut;
    longIn[y] = bestIn;
    cuts[y] = any;
    if (any) nCut += 1;
    else if (!bestTouch) longClean[y] = best;
    if (best >= minW && bestTouch) nTouch += 1;
  }

  // 3) たどり始める行を決める（幅が、よくある幅に近い行のうち、画面のまんなかに近い行）
  const minRows = Math.max(6, h * 0.05);
  let nWide = 0;
  for (let y = 0; y < h; y++) if (longest[y] >= minW) nWide += 1;
  if (nWide < minRows) return { found: false, why: 'too_small', sep };
  // len: 行ごとの区間の長さ（どの区間で数えるか）／mode: 0 切らない区間・1 切った区間・2 切った区間のうち、画面の中に収まっているもの
  const seedOf = (len, mode) => {
    const wide = [];
    for (let y = 0; y < h; y++) if (len[y] >= minW) wide.push(len[y]);
    if (wide.length < minRows) return null;
    const medW = median(wide);
    // まず、幅がよくある幅とほぼ同じ行からさがす。太い字やバーコードで中がとぎれた行は、
    // いちばん長い区間が短くなるので、ここでは選ばれない。無ければ、ゆるい幅（±20%）でさがす
    let seed = -1;
    for (const tolSeed of [o.SEED_TIGHT, 0.2]) {
      let seedD = Infinity;
      for (let y = 0; y < h; y++) {
        if (len[y] < medW * (1 - tolSeed) || len[y] > medW * (1 + tolSeed)) continue;
        const d = Math.abs(y - h / 2);
        if (d < seedD) { seedD = d; seed = y; }
      }
      if (seed >= 0) break;
    }
    if (seed < 0) return null;
    let run = null;
    for (let i = 0; i < runs[seed].length; i++) {
      const c = mode && cuts[seed] && cuts[seed][i];
      const [s, e] = c || runs[seed][i];
      if (mode === 2 && atEdge(s, e)) continue;
      if (!run || e - s > run[1] - run[0]) run = [s, e];
    }
    return run ? { seed, run } : null;
  };
  // どの区間から、たどり始めるか。
  //   2: いちばん長い区間が、画面の左右のふちに届いている行が多いのに、画面の中に収まる区間（切った区間も含む）のある行が十分にある
  //      （画面のふちまで続いているのは、紙ではなく、机に映った光など）→ 画面の中に収まっている区間から
  //   1: 紙の幅は、行が変わってもほぼ同じ。切った区間のほうが幅がそろう（外側にくっついているのは、紙ではない）→ 切った区間から
  //   0: どちらでもないとき（紙の全長にかかった、ふちのはっきりした影など）→ いちばん長い区間から（いままでどおり）
  let firstLen = longest, firstMode = 0, nIn = 0;
  for (let y = 0; y < h; y++) if (longIn[y] >= minW) nIn += 1;
  if (nTouch > nWide * 0.1 && nIn >= minRows && nIn >= nWide * o.CUT_IN_MIN) { firstLen = longIn; firstMode = 2; }
  else if (nCut) {
    const wide = [], wideCut = [];
    for (let y = 0; y < h; y++) {
      if (longest[y] >= minW) wide.push(longest[y]);
      if (longCut[y] >= minW) wideCut.push(longCut[y]);
    }
    if (wideCut.length >= minRows && spreadOf(wideCut) < spreadOf(wide) * o.CUT_SPREAD) { firstLen = longCut; firstMode = 1; }
  }
  const first = seedOf(firstLen, firstMode);
  if (!first) return { found: false, why: 'no_seed', sep };
  const pick = (y, cl, cr, rl, rr, tol) => {
    // その行の区間のうち、いまの帯といちばん重なるもの
    let best = null, bestOv = 0, bestI = -1;
    for (let i = 0; i < runs[y].length; i++) {
      const [s, e] = runs[y][i];
      const ov = Math.min(e, cr) - Math.max(s, cl) + 1;
      if (ov > bestOv) { bestOv = ov; best = [s, e]; bestI = i; }
    }
    if (!best) return null;
    // 机の反射などで切った候補があるときは、辺ごとに、紙のふち（rl・rr）に近いほうを採る
    const cut = cuts[y] && cuts[y][bestI];
    if (cut) {
      if (Math.abs(cut[0] - rl) < Math.abs(best[0] - rl)) best[0] = cut[0];
      if (Math.abs(cut[1] - rr) < Math.abs(best[1] - rr)) best[1] = cut[1];
    }
    // 紙の中が黒いかたまり（太い字・ロゴ・バーコード・はんこ）でとぎれている行は、紙の幅の中に収まっている区間をつなぐ
    // （机の反射などがくっついて、紙の幅からはみ出している区間は、切った候補が収まっていれば、そちらをつなぐ）
    let s = best[0], e = best[1], split = false;
    for (let i = 0; i < runs[y].length; i++) {
      let s2 = runs[y][i][0], e2 = runs[y][i][1];
      if (i === bestI) continue;
      if ((s2 < rl - tol || e2 > rr + tol) && cuts[y] && cuts[y][i]) { s2 = cuts[y][i][0]; e2 = cuts[y][i][1]; }
      if (s2 < rl - tol || e2 > rr + tol) continue;
      if (s2 < s) { s = s2; split = true; }
      if (e2 > e) { e = e2; split = true; }
    }
    return { s, e, split, cut };
  };
  // その行（p.s〜p.e）が、帯（a〜b）の続きとして筋が通るか（幅・重なり・位置）
  const fits = (p, a, b) => {
    const bw = b - a + 1, pw = p.e - p.s + 1;
    const ov = Math.min(p.e, b) - Math.max(p.s, a) + 1;
    const shift = Math.abs((p.s + p.e) / 2 - (a + b) / 2);
    return pw >= bw * 0.65 && pw <= bw * 1.35 && ov >= Math.min(pw, bw) * 0.6 && shift <= bw * 0.08 + 2;
  };
  // 片方のふちが紙のふち（a・b）の上にあり、もう片方だけが内側へ引っこんでいる行か（横から指がかかった行）
  const anchored = (p, a, b, tol) => {
    const inL = p.s - a, inR = b - p.e; // 内側へ引っこんだ量（＋が内側）
    return (Math.abs(inL) <= tol && inR >= -tol) || (Math.abs(inR) <= tol && inL >= -tol);
  };
  const maxSkip = Math.max(3, Math.round(h * o.SKIP_FRAC));
  // seed の行の区間 seedRun から、上と下へ、同じ帯をたどる
  const trackFrom = (seed, seedRun) => {
    const L = new Float32Array(h).fill(NaN), R = new Float32Array(h).fill(NaN);
    L[seed] = seedRun[0]; R[seed] = seedRun[1];
    // match: 左右のふちが、どちらも「紙のふち」に合った行の数／loose: 受け入れたが、どちらかのふちが合わなかった行（へこんだ行など。切りそろえた行は、bulge）
    // under: 切りそろえた行のうち、帯の外に続いているのが「帯より明るい物」だった行（[行, 明るいほうの区間の左, 右]）
    let hidden = 0, bulge = 0, match = 1, loose = 0;
    const under = [];
    const clips = []; // 切りそろえた行の、切りそろえる前の区間（[行, 左, 右, 切りそろえた側（1: 左／2: 右）]。画面の左右のふちに届いていないものだけ）
    const track = (dir) => {
      let cl = seedRun[0], cr = seedRun[1]; // いまの帯。受け入れた行に、ついていく（指でへこんだ行にも）
      let rl = cl, rr = cr;                 // 紙のふち。横への動きと、ゆっくりした幅の変化にだけ、ついていく（指でへこんだ行には、ついていかない）
      let skip = 0, pend = 0;
      let lastFull = seed; // とぎれの無い行のうち、いちばん先の行（帯は、ここまで）
      let lastGood = seed; // 中がとぎれた行も含めて、紙が続いていた、いちばん先の行
      for (let y = seed + dir; y >= 0 && y < h; y += dir) {
        const rw = rr - rl + 1;
        const tolR = rw * o.DENT_FRAC + 2;
        const p = pick(y, cl, cr, rl, rr, rw * o.MERGE_TOL + 2);
        // 受け入れるのは、次のどれか。
        //   ・「いまの帯」の続き（ゆっくり細くなる・太くなる形に、ついていく）
        //   ・「紙のふち」の続き（指などで細くなった行に慣れたあと、元の幅に戻った紙を「別のもの」と見ない）
        //   ・片方のふちが「紙のふち」の上にある（横から指がかかった行。へこんだ行として数える）
        // どの場合も、紙の幅の4割より細い行は、紙の続きとみない（細い残りを伝って、指の向こうへ抜けてしまうのを防ぐ）
        // 片方のふちが「紙のふち」の上にあり、もう片方だけが、急に外へ出ている行は、出ている側を「紙のふち」の位置に切りそろえる
        // （区間づくりの所で切れなかった、紙と同じくらい明るい反射・となりの物）。
        // 「急に」は、紙のふち（rl・rr）からも、いまの帯（cl・cr）からも、外れていること。
        //   ・指でへこんだ行から、元の幅に戻る行は、いまの帯からは外へ出るが、紙のふちからは出ない → 切りそろえない
        //   ・折れ・遠近で、ふちがなめらかに広がっていく紙は、紙のふちからは出ても、いまの帯からは出ない → 切りそろえない
        let clipped = 0; // 1: 左を切りそろえた／2: 右を切りそろえた
        if (p) {
          const outL = rl - p.s, outR = p.e - rr; // 紙のふちから、外へ出た量（＋が外側）
          const s0 = p.s, e0 = p.e;
          if (outL > tolR && cl - p.s > tolR && Math.abs(outR) <= tolR) { p.s = Math.round(rl); clipped = 1; }
          else if (outR > tolR && p.e - cr > tolR && Math.abs(outL) <= tolR) { p.e = Math.round(rr); clipped = 2; }
          if (clipped) {
            bulge += 1;
            if (!atEdge(s0, e0)) clips.push([y, s0, e0, clipped]);
            // 切りそろえた側が、段差の「明るいほう」の区間の途中で、帯の中に「暗いほう」も入っている → この帯は、もっと明るい物のとなりにある
            const c = p.cut;
            if (c && (clipped === 2 ? c[0] > rl + tolR && c[1] > rr + tolR : c[1] < rr - tolR && c[0] < rl - tolR)) under.push([y, c[0], c[1]]);
          }
        }
        const good = !!p && p.e - p.s + 1 >= rw * o.ANCHOR_MIN_W && (fits(p, cl, cr) || fits(p, rl, rr) || anchored(p, rl, rr, tolR));
        if (good) {
          L[y] = p.s; R[y] = p.e;
          if (!clipped) { if (Math.abs(p.s - rl) <= tolR && Math.abs(p.e - rr) <= tolR) match += 1; else loose += 1; }
          cl = cl * 0.7 + p.s * 0.3; cr = cr * 0.7 + p.e * 0.3;
          // 紙のふち: 動きの小さい側のふちに合わせて、横へずらす（傾いた紙に、ついていく）。
          // 幅は、ゆっくりとしか変えない（遠近で変わる分だけ。指でへこんだ形には、ついていかない）
          const dl = p.s - rl, dr = p.e - rr;
          if (clipped) {
            // 切りそろえた行は、見えている側のふちの動きだけで、横へずらす（幅は変えない）
            const d = clipped === 1 ? dr : dl;
            rl += d * 0.3; rr += d * 0.3;
          } else if (Math.min(Math.abs(dl), Math.abs(dr)) <= tolR) {
            const wLim = (rw * o.REF_WIDEN) / h;
            const lim = (v) => Math.max(-wLim, Math.min(wLim, v));
            if (Math.abs(dl) <= Math.abs(dr)) { rl += dl * 0.3; rr += dl * 0.3 + lim((dr - dl) * 0.3); }
            else { rr += dr * 0.3; rl += dr * 0.3 + lim((dl - dr) * 0.3); }
          }
          pend += skip; skip = 0; lastGood = y;
          // とぎれの無い行まで来たら、ここまでを帯に入れる
          if (!p.split) { hidden += pend; pend = 0; lastFull = y; }
        } else {
          skip += 1;
          if (skip > maxSkip) break;
        }
      }
      // 先のほうに残った「中がとぎれた行」は、帯に入れない
      // （とぎれの上と下に、とぎれの無い行があるときだけ、印刷とみる。はしまで続くとぎれは、指などが横切っている）
      for (let y = lastFull + dir; y >= 0 && y < h; y += dir) { L[y] = NaN; R[y] = NaN; }
      return { end: lastFull, reach: lastGood };
    };
    const tUp = track(-1), tDown = track(1);
    return { seed, seedRun, L, R, hidden, bulge, match, loose, under, clips, tUp, tDown };
  };
  let got = trackFrom(first.seed, first.run);
  const underMin = Math.max(6, h * o.UNDER_MIN);
  // 3') 片方を切りそろえた行があるときは、帯を細く見すぎていないかを確かめる。
  //   机に映った光と、紙にかかった影は、1行の明るさだけでは見分けられない（どちらも、明るい所のとなりに、少し暗い所ができる）。
  //   影のふちで切った区間からたどり始めると、紙の一部（影の外）だけを帯にしてしまい、影の無い行では、片方を切りそろえることになる。
  //   そこで、ほかの行（光も影もかかっていない行・切らない区間・切った区間）からもたどってみて、
  //   いまの帯を中に含む、もっと広い帯が、次のどちらかなら、そちらを採る（紙を欠かさないほうへ）。
  //     ・もっと多くの行で「紙のふち」に合う
  //     ・どの行でも、帯の幅いっぱいに紙が見えていて（へこんだ行が、ほぼ無い）、ふちの合う行も十分にある
  //       （紙の外にくっついた光なら、光の無い行で、帯がへこむ。紙にかかった影なら、へこまない）
  //   広い帯が画面のふちに届いているときは、乗りかえない（画面のふちまで続いているのは、机に映った光など）
  if (nCut && got.bulge) {
    const touch = (t) => atEdge(t.seedRun[0], t.seedRun[1]);
    // たどり始めた行のほうが、細すぎたのかもしれない（その行だけ、字のすぐ横で切れた・指の行だった、など）。
    // そのときは、ほかの行は、どれも、同じだけ外に、紙の本当のふちがあり、片方を切りそろえた行ばかりになる。
    // 次の3つがそろったら、切りそろえる前の区間のうち、まんなかの幅の行も、たどり始めの候補にする（採る条件は、ほかの候補と同じ）。
    //   ・切りそろえた行（切りそろえる前のふちが、画面の中に見えていた行。多い側だけ）が、左右とも合った行より多い
    //   ・切りそろえる前のふち（外へ出ていた側）が、1本のまっすぐな線に乗る（RESEED_LINE。紙のふちは、まっすぐ。
    //     机に映った光のふちは、でこぼこ。紙は正しく見つかっていて、となりの光が外へ出ているだけの場面で、光まで帯に入れない）
    //   ・「帯より明るい物のとなり」の印（under）が、少ない（多いときは、下の 3'') が、明るいほうから、たどり直す）
    // いまの帯（ほかの候補に乗りかえたあとなら、その帯）で見る。
    const reseedOf = (g) => {
      if (g.under.length >= underMin) return null;
      const nL = g.clips.reduce((n, c) => n + (c[3] === 1 ? 1 : 0), 0);
      const k = nL * 2 >= g.clips.length ? 1 : 2; // 切りそろえた行の多い側（1: 左／2: 右）
      const side = g.clips.filter((c) => c[3] === k);
      if (side.length <= Math.max(minRows, g.match)) return null;
      const ys = side.map((c) => c[0]), xs = side.map((c) => c[k]);
      const ln = fitLine(ys, xs);
      if (median(xs.map((x, i) => Math.abs(x - (ln.a * ys[i] + ln.b)))) > o.RESEED_LINE) return null;
      const m = side.slice().sort((a, b) => (a[2] - a[1]) - (b[2] - b[1]))[side.length >> 1];
      return { seed: m[0], run: [m[1], m[2]] };
    };
    for (const [len, mode] of [[longClean, 0], [longest, 0], [longCut, 1], [null, -1]]) {
      const c = mode < 0 ? reseedOf(got) : seedOf(len, mode);
      if (!c || (c.seed === first.seed && c.run[0] === first.run[0] && c.run[1] === first.run[1])) continue;
      const t = trackFrom(c.seed, c.run);
      // 広さを比べる行。切りそろえる前の区間からの候補は、その候補の行で比べる（いまの帯のたどり始めの行は、候補の帯では「へこんだ行」になる）
      const y = mode < 0 && !Number.isNaN(got.L[c.seed]) ? c.seed : got.seed, gw = got.R[y] - got.L[y], tolW = (gw + 1) * o.DENT_FRAC + 2;
      const wider = !Number.isNaN(t.L[y]) && t.L[y] <= got.L[y] + tolW && t.R[y] >= got.R[y] - tolW && t.R[y] - t.L[y] > gw + tolW;
      const rows = t.match + t.bulge + t.loose;
      const solid = t.loose <= Math.max(2, rows * o.WIDE_LOOSE_MAX) && t.match >= Math.max(minRows, rows * o.WIDE_MATCH_MIN);
      if (wider && (t.match > got.match || solid) && (!touch(t) || touch(got))) got = t;
    }
  }
  // 3'') 切りそろえた行で、帯の外に続いているのが「帯より明るい物」だったとき（帯の中には、段差の暗いほうも入っている）:
  //   いまの帯は、紙のとなり・紙の下にある、机に映った光など。明るいほうの区間から、たどり直す（紙は、いちばん明るい）。
  //   たどり直した帯が、いまの帯よりずっと短いときは、乗りかえない（紙のとなりの、紙より明るい小さな光のかけら）
  if (got.under.length >= underMin) {
    const [uy, us, ue] = got.under[got.under.length >> 1];
    const t = trackFrom(uy, [us, ue]);
    if (t.under.length * 2 < got.under.length && t.match >= Math.max(underMin, got.match * o.UNDER_MATCH_MIN)) got = t;
  }
  const { L, R, tUp, tDown, hidden, bulge } = got;
  let yTop = tUp.end, yBottom = tDown.end;

  // 4) 線を当てる
  const ys = [], xl = [], xr = [];
  for (let y = yTop; y <= yBottom; y++) if (!Number.isNaN(L[y])) { ys.push(y); xl.push(L[y]); xr.push(R[y] + 1); }
  if (ys.length < 6) return { found: false, why: 'too_small', sep };
  const left = fitLine(ys, xl), right = fitLine(ys, xr);
  const widths = ys.map((_, i) => xr[i] - xl[i]);
  const widthPx = median(widths);
  const slope = (left.a + right.a) / 2;
  const lengthPx = (yBottom - yTop + 1) * Math.sqrt(1 + slope * slope);
  if (widthPx < minW || lengthPx < Math.max(widthPx * o.MIN_LEN_WHOLE, h * o.MIN_LEN_H)) return { found: false, why: 'too_small', sep };

  // 5) はしの形。画面のふちまで続いていれば out。画面の中で終わっていれば、形を見て seen か covered
  const margin = Math.max(2, Math.round(h * o.EDGE_MARGIN));
  const xc = (yy) => ((left.a + right.a) * yy + left.b + right.b) / 2;
  let topKind = 'out', bottomKind = 'out', topEnd = null, bottomEnd = null;
  // 紙が画面のふちまで続いているか は、中がとぎれた行も含めて見る
  // （画面のふちが、太い字やバーコードをちょうど横切っているとき、「はしが隠れている」にしない）
  // 幅いっぱいに紙が見えている行（左右のふちが、どちらも線に合っている行）。はしの形を見るときに使う
  const fullRow = new Uint8Array(h);
  const fullTol = Math.max(3, widthPx * o.DENT_FRAC);
  for (let y = yTop; y <= yBottom; y++) {
    if (!Number.isNaN(L[y]) && (forced[y] || (Math.abs(L[y] - (left.a * y + left.b)) <= fullTol && Math.abs(R[y] + 1 - (right.a * y + right.b)) <= fullTol))) fullRow[y] = 1;
  }
  // はしの線が見えたら、帯のはしを、その線（帯のまんなかでの高さ）まで寄せる。
  // 内側へ寄せるのは、4行までか、幅いっぱいに紙が見えている最初の行まで（紙を欠かさない）。
  // 机の木目の光の粒を伝って、帯が、紙のはしより外へ伸びていることがある。そのぶんを戻す
  if (tUp.reach >= margin) {
    const e = endShape(gray, mask, w, h, left, right, yTop, -1, widthPx, o, fullRow);
    topKind = e.kind; topEnd = e.line;
    if (e.line) {
      const yLine = Math.round(e.line.a * xc(yTop) + e.line.b);
      let lim = yTop;
      while (lim < yLine && lim < yBottom && !fullRow[lim]) lim += 1;
      yTop = Math.max(0, Math.min(Math.max(yTop + 4, lim), yLine));
    }
  }
  if (tDown.reach <= h - 1 - margin) {
    const e = endShape(gray, mask, w, h, left, right, yBottom, 1, widthPx, o, fullRow);
    bottomKind = e.kind; bottomEnd = e.line;
    if (e.line) {
      const yLine = Math.round(e.line.a * xc(yBottom) + e.line.b);
      let lim = yBottom;
      while (lim > yLine && lim > yTop && !fullRow[lim]) lim -= 1;
      yBottom = Math.min(h - 1, Math.max(Math.min(yBottom - 4, lim), yLine));
    }
  }
  // はしを寄せて、帯から外れた行は、「隠れた行」に数えない（机の木目の光の粒を伝って、紙の外へ伸びていた分）
  let hiddenIn = hidden;
  for (let y = tUp.end; y < yTop; y++) if (Number.isNaN(L[y])) hiddenIn -= 1;
  for (let y = tDown.end; y > yBottom; y--) if (Number.isNaN(L[y])) hiddenIn -= 1;
  if (hiddenIn < 0) hiddenIn = 0;

  // 幅のわりに短い帯は、上と下のはしが両方見えているときだけ、紙とみなす（横長の領収書・小さい紙）。
  // はしが見えていない短い帯は、紙ではないもの（別の紙のはし・光の反射）を拾っていることが多い
  if (lengthPx < widthPx * o.MIN_LEN_FRAC && !(topKind === 'seen' && bottomKind === 'seen')) return { found: false, why: 'too_small', sep };

  // 行ごとのふち（隠れた行は、線の値で埋める）。線から大きく外れた行は「へこみ・出っぱり」
  const n = yBottom - yTop + 1;
  const rowsL = new Float32Array(n), rowsR = new Float32Array(n);
  const dentTol = Math.max(3, widthPx * o.DENT_FRAC);
  const ends = [[topEnd, true], [bottomEnd, false]];
  // 線からのずれ（曲線づくり用）。隠れた行・はしの線でななめに切れる側・画面のふちに届いている側は、分からない（NaN）
  const resL = new Float32Array(n).fill(NaN), resR = new Float32Array(n).fill(NaN);
  let touch = 0, dent = 0;
  for (let y = yTop; y <= yBottom; y++) {
    const k = y - yTop;
    const fl = left.a * y + left.b, fr = right.a * y + right.b;
    // 傾いた紙では、はしの近くの行が、はしの線でななめに切れる。切れる側のふちは「へこみ」に数えない
    // （数えると、少し傾けて置いただけで「指や物がかかっています」になる）
    let el = fl, er = fr, cutL = false, cutR = false;
    for (const [end, isTop] of ends) {
      if (!end || Math.abs(end.a) < 1e-4) continue;
      const xCut = (y - end.b) / end.a; // はしの線が、この行を横切る所
      if (xCut <= fl - dentTol || xCut >= fr + dentTol) continue;
      // 上のはし: 紙は線より下。下のはし: 紙は線より上。線の傾きの向きで、紙が残る側が決まる
      if (isTop ? end.a > 0 : end.a < 0) { er = Math.min(er, xCut); cutR = true; } else { el = Math.max(el, xCut); cutL = true; }
    }
    const has = !Number.isNaN(L[y]);
    rowsL[k] = has ? L[y] : Math.min(el, er);
    rowsR[k] = has ? R[y] + 1 : Math.max(el, er);
    if (!has) continue;
    // 画面のふちに届いている側は、紙のふちではない（紙は、画面の外へ続いている）ので、入れない
    if (!cutL && L[y] > 1) resL[k] = L[y] - fl;
    if (!cutR && R[y] < w - 2) resR[k] = R[y] + 1 - fr;
    if (L[y] <= 1 || R[y] >= w - 2) touch += 1;
    const badL = cutL ? L[y] < fl - dentTol : Math.abs(L[y] - fl) > dentTol;
    const badR = cutR ? R[y] + 1 > fr + dentTol : Math.abs(R[y] + 1 - fr) > dentTol;
    if (badL || badR) dent += 1;
  }
  const sideClipped = touch > ys.length * 0.1;
  // 7) ふちの曲線（幅そろえ用）。線とほとんど同じなら、作らない。
  //    左右が画面からはみ出している紙でも、作らない（見えているのは、紙のふちではなく、画面のふち。撮り直しになる）
  let curveL = null, curveR = null;
  if (n >= 2 && !sideClipped) {
    const maxDev = widthPx * o.CURVE_MAX;
    const dL = edgeCurve(resL, -1, o.CURVE_SLOPE, maxDev, o.CURVE_MED, o.CURVE_SMOOTH);
    const dR = edgeCurve(resR, 1, o.CURVE_SLOPE, maxDev, o.CURVE_MED, o.CURVE_SMOOTH);
    let big = 0;
    for (let k = 0; k < n; k++) { if (Math.abs(dL[k]) > big) big = Math.abs(dL[k]); if (Math.abs(dR[k]) > big) big = Math.abs(dR[k]); }
    if (big >= Math.max(2, widthPx * o.CURVE_MIN)) {
      curveL = new Float32Array(n); curveR = new Float32Array(n);
      for (let k = 0; k < n; k++) {
        const y = yTop + k;
        curveL[k] = left.a * y + left.b + dL[k];
        curveR[k] = right.a * y + right.b + dR[k];
      }
    }
  }
  return {
    found: true,
    left, right, yTop, yBottom,
    topSeen: topKind === 'seen',
    bottomSeen: bottomKind === 'seen',
    topKind, bottomKind, topEnd, bottomEnd,
    sideClipped,
    // 左右がはみ出していて、たてが短い → 長いレシートを横向きに置いている
    sideways: sideClipped && topKind !== 'out' && bottomKind !== 'out' && lengthPx < widthPx * o.SIDEWAYS_FRAC,
    widthPx, lengthPx: (yBottom - yTop + 1) * Math.sqrt(1 + slope * slope),
    tiltDeg: (Math.atan(slope) * 180) / Math.PI,
    sep, hiddenRows: hiddenIn, dentRows: dent, bulgeRows: bulge,
    rowsL, rowsR,
    curveL, curveR, // 折れ・反りで曲がったふち（行ごとの位置。まっすぐな紙は null）
  };
  };
  let res = core();
  // 8) 折れ目・影の先。はしが「見えた」「隠れている」になった側で、その先に、紙が続いていないかを確かめる。
  //    折れ目の先の面は、光に背を向けると、机との分け目（thr）より暗く写る。そのままだと、折れ目を「紙のはし」とみて、先を切り落とす（案内も出ない）。
  //    すぐ外の机よりは明るく、左右のふちが、帯のふちの続きにある行が続いていれば、紙の続きとみて、紙らしい所（mask）に足し、もう一度たどる。
  let openTop = false, openBottom = false;
  for (let pass = 0; pass < 2 && res.found; pass++) {
    const added = extendPastShade(gray, sat, mask, forced, w, h, res, thr, sP / nP, o);
    if (!added.rows) break;
    const r2 = core();
    // もとの帯を含む帯になったときだけ、乗りかえる
    const ok = r2.found && r2.yTop <= res.yTop + 2 && r2.yBottom >= res.yBottom - 2 && Math.abs(r2.widthPx - res.widthPx) <= res.widthPx * o.EXT_WIDTH;
    if (!ok) {
      // 続きは見えたのに、たどり直せなかった → そのはしは「見えた」とは言えない（案内を出す）
      if (added.top && res.topKind === 'seen') { res.topKind = 'covered'; res.topSeen = false; res.topEnd = null; }
      if (added.bottom && res.bottomKind === 'seen') { res.bottomKind = 'covered'; res.bottomSeen = false; res.bottomEnd = null; }
      break;
    }
    // 続きの最後が「片方のふちは見えるが、もう片方は、机と見分けられないまま」だったはしは、「見えた」とは言えない（その先にも、紙が続いているかもしれない）
    // （この回に、何も足さなかったはしは、前の回の印のまま）
    if (added.top) openTop = added.openTop;
    if (added.bottom) openBottom = added.openBottom;
    if (openTop && r2.topKind === 'seen') { r2.topKind = 'covered'; r2.topSeen = false; r2.topEnd = null; }
    if (openBottom && r2.bottomKind === 'seen') { r2.bottomKind = 'covered'; r2.bottomSeen = false; r2.bottomEnd = null; }
    r2.extRows = (res.extRows || 0) + added.rows;
    res = r2;
  }
  return res;
}

/**
 * 帯のはしの先に、紙が続いていないかを確かめる（紙より暗いが、すぐ外の机よりは明るい面＝折れ目の先・影の中）。
 * 行ごとに、左右のふちを、線の続きの近くでさがす。
 *   ・左右とも、ふちが見える行 → 紙の続き（forced に印を付ける）
 *   ・片方だけ見える行 → ななめのはし（かどの先）か、もう片方のふちが机と同じ明るさ。見えるほうのふちから、紙の明るさの所だけを足す（印は付けない）
 *   ・片方だけ見えて、そのふちも、うすい行 → すぐ前の行と明るさが同じで、見えないほうの内側も紙の明るさで、あいだが平らなときだけ、つなぎとして足す
 *     （「暗い紙の行」には数えない。それだけでは、何も足さない）
 * 最初の行（さがす幅が広い）のふちは、findEdgeFirst で決める（紙のふちらしく、次の行にも、同じ所に続いている段差。ななめに写った折れ目の段差を、ふちに採らない）。
 * 「机との分け目より暗い、平らな紙の行」（今まで、紙とみていなかった行）が、EXT_MIN_ROWS 行より少なければ、何も足さない（＝今までと同じ）。
 * その行に数えるのは、ふちのあいだが、なめらかで（smooth）・色が、明るい所の紙と、大きくは違わず（plain）・見えているふちが、帯のふちの線の続きの近くにある（onLine）行だけ
 * （紙のはしの先に、紙の幅と同じくらいの広さの、机に映った光があるとき、それを、暗い紙の続きとみない）。
 * @returns {{ rows: number, top: number, bottom: number, openTop: boolean, openBottom: boolean }} 足した行の数。
 *   open は、そのはしを「見えた」と言えない印（片方のふちが、机と見分けられない行があった・続きが終わった先にも、うすい手がかりの行が続いている）
 */
function extendPastShade(gray, sat, mask, forced, w, h, band, thr, paperV, o) {
  const { left, right, yTop, yBottom, widthPx } = band;
  const minRows = o.EXT_MIN_ROWS;
  const strip = Math.max(3, Math.round(widthPx * 0.06));
  const inset = Math.max(2, Math.round(widthPx * 0.06));
  // その行の x0〜x1 の明るさ（暗い順に並べたときの、上から3割めの値。字の暗い所・木目の暗い所を、よける）。
  // ふちの内と外を、同じ取り方で比べる（内だけ明るめに取ると、木目のある机で「内のほうが明るい」と見まちがえる）
  const pick = (y, x0, x1) => {
    const a = [];
    for (let x = x0; x <= x1; x++) a.push(gray[y * w + x]);
    a.sort((p, q2) => p - q2);
    return a[Math.min(a.length - 1, Math.floor(a.length * 0.7))];
  };
  // ふち（rise＝+1: 左のふち。外から内へ、明るくなる所／-1: 右のふち）を、xc のまわり ±tol でさがす
  const findEdge = (y, xc, tol, rise) => {
    let best = -1, bestV = 0;
    const row = y * w;
    for (let x = Math.max(4, Math.round(xc - tol)); x <= Math.min(w - 5, Math.round(xc + tol)); x++) {
      const inn = gray[row + x + rise] + gray[row + x + 2 * rise] + gray[row + x + 3 * rise];
      const out = gray[row + x - rise] + gray[row + x - 2 * rise] + gray[row + x - 3 * rise];
      if (inn - out > bestV) { bestV = inn - out; best = x; }
    }
    return best;
  };
  // 続きをさがす最初の行（さがす幅が広い行）で、ふちを決める。
  // いちばん強い段差（findEdge の答え）が、紙のふちらしく（ok）、次の行にも、同じ所に続いていれば（keeps）、それを採る（＝findEdge と同じ答え）。
  // そうでなければ、それより外側（机の側）の、段差の山（となりより大きい所）のうち、紙のふちらしくて、次の行にも続いているものを、強い順にさがす。
  // 無ければ、いちばん強い段差（findEdge と同じ答え）。
  // 折れ目が、ななめに写っていると、折れ目（明るい面と、暗い面の境）が、紙のふちのすぐ内側を横切る行がある。そこでは、いちばん強い段差は、折れ目のほう。
  // 折れ目の段差は、1行ごとに、横へ大きく動く（次の行には、同じ所に無い）。紙のふちは、次の行にも、ほぼ同じ所にある
  const findEdgeFirst = (y, xc, tol, rise, ok, slope, dir) => {
    const strongest = findEdge(y, xc, tol, rise);
    if (strongest < 0 || !(o.EXT_KEEP_ROWS > 0)) return strongest;
    const stepAt = (yy, x) => { const r = yy * w; return gray[r + x + rise] + gray[r + x + 2 * rise] + gray[r + x + 3 * rise] - gray[r + x - rise] - gray[r + x - 2 * rise] - gray[r + x - 3 * rise]; };
    const floor = 3 * o.EXT_STEP, tolRow = Math.max(2, widthPx * o.EXT_TOL);
    const keeps = (x) => {
      let px = x;
      for (let k = 1; k <= o.EXT_KEEP_ROWS; k++) {
        const yy = y + dir * k;
        if (yy < 0 || yy >= h) return true; // 絵のはし。確かめられない行は、問わない
        px += slope * dir;
        let best = -1, bestV = floor - 1;
        for (let xx = Math.max(4, Math.round(px - tolRow)); xx <= Math.min(w - 5, Math.round(px + tolRow)); xx++) { const v = stepAt(yy, xx); if (v > bestV) { bestV = v; best = xx; } }
        if (best < 0) return false;
        px = best;
      }
      return true;
    };
    if (ok(strongest) && keeps(strongest)) return strongest;
    const x0 = Math.max(4, Math.round(xc - tol)), x1 = Math.min(w - 5, Math.round(xc + tol)), cands = [];
    for (let x = x0; x <= x1; x++) {
      const v = stepAt(y, x);
      if (v < floor || (x > x0 && stepAt(y, x - 1) > v) || (x < x1 && stepAt(y, x + 1) >= v)) continue; // 山だけ
      cands.push([v, x]);
    }
    cands.sort((p, q2) => q2[0] - p[0] || p[1] - q2[1]);
    // 採り直すのは、いちばん強い段差より、外側（机の側）の山だけ。折れ目は、紙の中にある。本当のふちは、折れ目より外側
    // （内側の山に採り直すと、紙のかどの所で、ななめのはしや、机に映った光のふちに乗ってしまう）
    for (const [, x] of cands) if ((rise > 0 ? x < strongest : x > strongest) && ok(x) && keeps(x)) return x;
    return strongest;
  };
  // ふちのあいだ（x0〜x1）が、なめらかか。となりあう3画素ずつの平均の差を集めて、まんなかの値を見る（字の線・1画素の粒は、まんなかの値には、ひびかない）。
  // 影の中の紙は、なめらか。机に映った光（紙の幅と同じくらいの広さで、紙のはしの先にあると、暗い紙の続きに見える）は、木目で、ざらついている
  const smooth = (y, x0, x1, level) => {
    const a = [], row = y * w;
    for (let x = x0; x + 5 <= x1; x++) a.push(Math.abs(gray[row + x + 3] + gray[row + x + 4] + gray[row + x + 5] - gray[row + x] - gray[row + x + 1] - gray[row + x + 2]));
    if (!a.length) return true;
    a.sort((p, q2) => p - q2);
    return a[a.length >> 1] <= 3 * level * o.EXT_ROUGH;
  };
  // 明るい所の紙の、色のかたより（色の濃さ÷明るさ）。帯の中の、机との分け目より明るい所を、4行おきに集める
  let tS = 0, tG = 0;
  for (let y = yTop; y <= yBottom; y += 4) {
    const x0 = Math.max(0, Math.round(left.a * y + left.b) + inset), x1 = Math.min(w - 1, Math.round(right.a * y + right.b) - 1 - inset);
    for (let x = x0; x <= x1; x++) { const i = y * w + x; if (gray[i] > thr) { tS += sat[i]; tG += gray[i]; } }
  }
  const paperTint = tG > 0 ? tS / tG : 0;
  // ふちのあいだ（x0〜x1）の、その行の分け目（mid）より明るい所の色が、明るい所の紙と、大きくは違わないか。
  // 影の中の紙は、色が、ほとんど変わらない。木の机に映った光は、茶色い（木目が弱くて、なめらかに見える所でも）
  const plain = (y, x0, x1, mid) => {
    let sS = 0, sG = 0;
    for (let x = x0, row = y * w; x <= x1; x++) if (gray[row + x] >= mid) { sS += sat[row + x]; sG += gray[row + x]; }
    return sG <= 0 || sS / sG <= paperTint + o.EXT_TINT;
  };
  // 見えているふち（kind 3: 左右とも／1: 左だけ／2: 右だけ）が、帯のふちの線の続きの近くにあるか。
  // 折れ目の先の面の、紙のふちは、線の続きの近くにある。机に映った光のふちは、追っていくと、線の続きから、少しずつ離れていく
  const onLine = (y, xl, xr, kind) => (kind === 2 || Math.abs(xl - (left.a * y + left.b)) <= widthPx * o.EXT_DRIFT) && (kind === 1 || Math.abs(xr - (right.a * y + right.b - 1)) <= widthPx * o.EXT_DRIFT);
  const tryEnd = (dir) => {
    const back = Math.min(o.EXT_BACK, (yBottom - yTop) >> 2);
    const yEnd = (dir < 0 ? yTop : yBottom) - dir * back;
    let el = left.a * yEnd + left.b, er = right.a * yEnd + right.b - 1;
    const rowsOk = []; // [y, x0, x1, 分け目, 種類（3: 左右とも見えた／1: 左だけ／2: 右だけ）]
    let miss = 0, dark = 0, first = true, lastL = 0, lastR = 0, lastLevel = 0, openRows = 0, weak = 0;
    let prevIL = 0, prevIR = 0; // すぐ前の行の、ふちの内側の明るさ（その行を受け入れたかどうかに関わらず）
    for (let y = yEnd + dir; y >= 0 && y < h; y += dir) {
      const pl = el + left.a * dir, pr = er + right.a * dir;
      // ふちをさがす幅。最初の行は広く（EXT_TOL0）。紙が、画面の左右のふちに近いときは、ふちの外の机を比べる帯（strip）が、画面に収まる分まで、せばめる
      const tolMin = Math.max(2, widthPx * o.EXT_TOL);
      const tol = first ? Math.max(tolMin, Math.min(Math.max(3, widthPx * o.EXT_TOL0), pl - strip - 3, w - 1 - pr - strip - 3)) : tolMin;
      let kind = 0, xl = -1, xr = -1, mid = 0, fillMid = 0, level = 0, isOpen = false, even = true, faint = false, flat = false, soft = false, rawL = 0, rawR = 0;
      if (pl - tol - strip - 3 >= 0 && pr + tol + strip + 3 < w) {
        if (first) {
          // 最初の行は、さがす幅が広い。ふちらしくて、次の行にも続いている段差を採る
          const edgeOkL = (x) => { const a = pick(y, x - 2 - strip, x - 2), b = pick(y, x + 2, x + 2 + strip); return b >= a * o.EXT_RATIO && b - a >= o.EXT_STEP && b >= paperV * o.EXT_MIN_LEVEL; };
          const edgeOkR = (x) => { const a = pick(y, x + 2, x + 2 + strip), b = pick(y, x - 2 - strip, x - 2); return b >= a * o.EXT_RATIO && b - a >= o.EXT_STEP && b >= paperV * o.EXT_MIN_LEVEL; };
          xl = findEdgeFirst(y, pl, tol, 1, edgeOkL, left.a, dir); xr = findEdgeFirst(y, pr, tol, -1, edgeOkR, right.a, dir);
        } else { xl = findEdge(y, pl, tol, 1); xr = findEdge(y, pr, tol, -1); }
        let oL = 0, iL = 0, oR = 0, iR = 0, okL = false, okR = false;
        if (xl >= 0) { oL = pick(y, xl - 2 - strip, xl - 2); iL = pick(y, xl + 2, xl + 2 + strip); okL = iL >= oL * o.EXT_RATIO && iL - oL >= o.EXT_STEP && iL >= paperV * o.EXT_MIN_LEVEL; }
        if (xr >= 0) { oR = pick(y, xr + 2, xr + 2 + strip); iR = pick(y, xr - 2 - strip, xr - 2); okR = iR >= oR * o.EXT_RATIO && iR - oR >= o.EXT_STEP && iR >= paperV * o.EXT_MIN_LEVEL; }
        faint = (xl >= 0 && iL >= oL * o.EXT_FAINT && iL - oL >= o.EXT_FAINT_STEP) || (xr >= 0 && iR >= oR * o.EXT_FAINT && iR - oR >= o.EXT_FAINT_STEP);
        rawL = iL; rawR = iR;
        if (okL && okR && xr - xl > strip * 2 + 4 && Math.abs(xr - xl + 1 - widthPx) <= widthPx * o.EXT_WIDTH) {
          mid = Math.min((oL + iL) / 2, (oR + iR) / 2);
          // ふちのあいだが、紙らしいか（その行の分け目より明るく、色が無い所が、十分にある）
          let n = 0, fill = 0;
          for (let x = xl + inset; x <= xr - inset; x++) { n += 1; if (gray[y * w + x] >= mid && sat[y * w + x] < o.SAT_MAX) fill += 1; }
          if (n > 0 && fill >= n * o.EXT_FILL) { kind = 3; level = Math.min(iL, iR); even = level >= Math.max(iL, iR) * o.EXT_EVEN; flat = fill >= n * o.EXT_DARK_FILL; }
        }
        if (!kind && !first) {
          // 片方だけ。見えるほうは、前の行の、その側の紙の明るさと、大きくは違わないこと（near）。はっきり（EXT_RATIO1）見えていれば、one
          const nearL = okL && lastL > 0 && iL >= lastL * 0.6 && iL <= lastL * 1.6;
          const nearR = okR && lastR > 0 && iR >= lastR * 0.6 && iR <= lastR * 1.6;
          const oneL = nearL && iL >= oL * o.EXT_RATIO1;
          const oneR = nearR && iR >= oR * o.EXT_RATIO1;
          let side = oneL && !oneR ? 1 : oneR && !oneL ? 2 : 0;
          // うすいふち（EXT_RATIO は超えるが、EXT_RATIO1 に届かない）しか見えない行。影の面が、片側の机と同じ明るさになった紙かもしれない。
          // 次の3つが、そろったときだけ、受け入れる（soft）:
          //   ・その側の明るさが、すぐ前の行と、ほとんど同じ（EXT_STEADY。紙のはしの、ぼけた数行は、1行ごとに大きく変わる）
          //   ・見えないほうの内側も、紙の明るさ（isOpen）・あいだが平ら（EXT_DARK_FILL）← 下で確かめる
          //  （机の木目・机に落ちた紙の影の境目は、あいだが平らでない）
          if (!side && !oneL && !oneR && nearL !== nearR) {
            const steady = nearL ? prevIL > 0 && Math.abs(iL - prevIL) <= prevIL * o.EXT_STEADY : prevIR > 0 && Math.abs(iR - prevIR) <= prevIR * o.EXT_STEADY;
            if (steady) { side = nearL ? 1 : 2; soft = true; }
          }
          // 見えないほうの、ふちの内側が、紙の明るさのまま（isOpen）→ 紙は続いているが、そのふちが、机と見分けられない。
          // 机の明るさ → かどの先（ななめのはし）
          // 足すのは、見えるほうのふちから、つながっている紙だけ。明るさの分け目（fillMid）は、もう片方の机も見て決める
          // （見えるほうの外が、紙の影で暗いと、mid が低くなって、もう片方の、明るい机まで「紙」に入ってしまう。はしの線が、ずれる）
          if (side === 1) { kind = 1; mid = (oL + iL) / 2; level = iL; xr = Math.round(pr); isOpen = pick(y, xr - 2 - strip, xr - 2) >= mid; fillMid = Math.max(mid, (pick(y, xr + 2, xr + 2 + strip) + iL) / 2); }
          else if (side === 2) { kind = 2; mid = (oR + iR) / 2; level = iR; xl = Math.round(pl); isOpen = pick(y, xl + 2, xl + 2 + strip) >= mid; fillMid = Math.max(mid, (pick(y, xl - 2 - strip, xl - 2) + iR) / 2); }
        }
      }
      if (kind && kind !== 3 && isOpen) {
        // 片方のふちは、机と見分けられないが、紙は続いている行。見込みの幅のあいだが、平らな紙か
        let n = 0, fill = 0;
        for (let x = xl + inset; x <= xr - inset; x++) { n += 1; if (gray[y * w + x] >= mid && sat[y * w + x] < o.SAT_MAX) fill += 1; }
        flat = n > 0 && fill >= n * o.EXT_DARK_FILL;
      }
      // うすいふちの行は、紙が続いていて、あいだが平らなときだけ
      if (soft && !(isOpen && flat)) { kind = 0; isOpen = false; level = 0; }
      prevIL = rawL; prevIR = rawR;
      if (kind) {
        rowsOk.push([y, xl, xr, kind === 3 ? mid : fillMid, kind]);
        // 「机との分け目より暗い紙の行」に数えるのは、ふちのあいだが平らな行だけ:
        //   ・左右とも、ふちが見えて、左右の明るさが、そろっている行
        //   ・片方のふちだけ見えて、見えないほうの内側も、紙の明るさのままの行（紙は続いているが、そのふちが、机と見分けられない）
        // （ななめのはしの先＝片方が紙・もう片方が机の行や、机の木目のすじは、数えない。
        //   うすいふちの行も、数えない: つなぎにはなるが、それだけでは「紙が続いている」証拠にしない）
        if (flat && !soft && (kind === 3 ? even : isOpen) && level <= thr && lastLevel > 0 && Math.abs(level - lastLevel) <= lastLevel * o.EXT_STEADY && smooth(y, xl + inset, xr - inset, level) && plain(y, xl + inset, xr - inset, mid) && onLine(y, xl, xr, kind)) dark += 1;
        lastLevel = level;
        if (kind !== 2) { el = xl; lastL = pick(y, xl + 2, xl + 2 + strip); } else el = pl;
        if (kind !== 1) { er = xr; lastR = pick(y, xr - 2 - strip, xr - 2); } else er = pr;
        miss = 0; weak = 0; first = false; if (isOpen) openRows += 1;
      } else {
        miss += 1;
        if (faint) weak += 1;
        if (miss > o.EXT_GAP) break;
        el = pl; er = pr;
      }
    }
    // 分け目より暗い行（今まで、紙とみていなかった行）が、あるときだけ、足す
    if (dark < minRows) return { rows: 0, open: false };
    const gapMax = Math.max(4, Math.round(w * o.GAP_FRAC)); // 字などの、短いとぎれは、またぐ
    for (const [y, x0, x1, mid, kind] of rowsOk) {
      const isPaper = (x) => gray[y * w + x] >= mid && sat[y * w + x] < o.SAT_MAX;
      if (kind === 3) {
        forced[y] = 1;
        for (let x = x0; x <= x1; x++) if (isPaper(x)) mask[y * w + x] = 1;
      } else if (kind === 1) {
        for (let x = x0, gap = 0; x <= x1 && gap <= gapMax; x++) { if (isPaper(x)) { mask[y * w + x] = 1; gap = 0; } else gap += 1; }
      } else {
        for (let x = x1, gap = 0; x >= x0 && gap <= gapMax; x--) { if (isPaper(x)) { mask[y * w + x] = 1; gap = 0; } else gap += 1; }
      }
    }
    // このはしを「見えた」と言ってよいか。
    //  ・片方のふちが、机と見分けられない行が、あった（その側で、紙が、どこまで続くか分からない）
    //  ・続きが終わった先にも、まだ「外より内が、少し明るい」行が続いている（紙が、机とほとんど同じ明るさまで暗くなっただけで、まだ先がある）
    // どちらかなら、言わない（案内を出す）
    return { rows: rowsOk.length, open: openRows >= o.EXT_OPEN_ROWS || weak >= o.EXT_GAP };
  };
  const none = { rows: 0, open: false };
  const t = band.topKind !== 'out' ? tryEnd(-1) : none;
  const b = band.bottomKind !== 'out' ? tryEnd(1) : none;
  return { rows: t.rows + b.rows, top: t.rows, bottom: b.rows, openTop: t.open, openBottom: b.open };
}

/**
 * ふちの曲線（まっすぐな線からの、ずれ）を作る。
 * res は、行ごとの「見つけたふち − 線」（分からない行は NaN）。outer は、紙の外側の向き（左のふちは −1、右のふちは +1）。
 * 1行あたり slope までしか動かない線のうち、いちばん外側を通るものを返す（内側へのへこみ＝指・物・黒いかたまりは、またいで通る）。
 * @returns {Float32Array} 行ごとの、線からのずれ（px。外側が outer の向き）
 */
export function edgeCurve(res, outer, slope, maxDev, medR = 3, smoothR = 4) {
  const n = res.length;
  const out = new Float32Array(n);
  // 分からない行は、前後の分かる行から、まっすぐにつなぐ（はしは、いちばん近い行の値）
  const v = new Float64Array(n);
  let prev = -1;
  for (let k = 0; k < n; k++) {
    if (Number.isNaN(res[k])) continue;
    v[k] = res[k];
    if (prev < 0) for (let j = 0; j < k; j++) v[j] = res[k];
    else for (let j = prev + 1; j < k; j++) v[j] = res[prev] + ((res[k] - res[prev]) * (j - prev)) / (k - prev);
    prev = k;
  }
  if (prev < 0) return out; // どの行も分からない → ずれなし
  for (let j = prev + 1; j < n; j++) v[j] = res[prev];
  // 1行だけ飛び出した値をならす（前後 medR 行の、まんなかの値）
  const m = new Float64Array(n);
  const win = [];
  for (let k = 0; k < n; k++) {
    win.length = 0;
    for (let j = Math.max(0, k - medR); j <= Math.min(n - 1, k + medR); j++) win.push(v[j]);
    win.sort((a, b) => a - b);
    m[k] = win[win.length >> 1];
  }
  // いちばん外側を通る、なだらかな線（外側を「小さいほう」にそろえて計算する）
  const c = new Float64Array(n);
  for (let k = 0; k < n; k++) c[k] = m[k] * -outer;
  for (let k = 1; k < n; k++) if (c[k - 1] + slope < c[k]) c[k] = c[k - 1] + slope;
  for (let k = n - 2; k >= 0; k--) if (c[k + 1] + slope < c[k]) c[k] = c[k + 1] + slope;
  // 線が追えなかった行（急に内側へへこんだ所）は、その前と後ろを、まっすぐにつなぐ（へこみの中へ、山の形に入りこまない）
  for (let k = 0; k < n; k++) {
    if (m[k] * -outer - c[k] <= 1) continue;
    let b = k;
    while (b + 1 < n && m[b + 1] * -outer - c[b + 1] > 1) b += 1;
    const a = k - 1, z = b + 1;
    for (let j = k; j <= b; j++) {
      if (a >= 0 && z < n) c[j] = c[a] + ((c[z] - c[a]) * (j - a)) / (z - a);
      else if (a >= 0) c[j] = c[a];
      else if (z < n) c[j] = c[z];
    }
    k = b;
  }
  // 角を丸めて、離れすぎないようにする
  for (let k = 0; k < n; k++) {
    let acc = 0, cnt = 0;
    for (let j = Math.max(0, k - smoothR); j <= Math.min(n - 1, k + smoothR); j++) { acc += c[j]; cnt += 1; }
    const d = (acc / cnt) * -outer;
    out[k] = Math.max(-maxDev, Math.min(maxDev, d));
  }
  return out;
}

/**
 * 幅そろえ（折れ・反りで曲がった紙を、行ごとに同じ幅へ引きのばす）のための数字を出す。曲線が無い（まっすぐな紙）なら null。
 * 元の絵の点 (X, Y) は、行 i = (Y − y0) / dy のところで、X' = off[i] + mul[i] × X へ動かす（rectify.js の rectifyGray に渡す）。
 * padL・padR は、動かした先が、四すみを囲む範囲から、左右へどれだけはみ出しうるか（px）。
 * @returns {{ y0: number, dy: number, off: Float64Array, mul: Float64Array, padL: number, padR: number }|null}
 */
export function bandWarp(band) {
  if (!band || !band.found || !band.curveL || !band.curveR) return null;
  const { left, right, yTop, curveL, curveR } = band;
  const n = curveL.length;
  if (n < 2 || curveR.length !== n) return null;
  const off = new Float64Array(n), mul = new Float64Array(n);
  let padL = 0, padR = 0;
  for (let i = 0; i < n; i++) {
    const y = yTop + i;
    const xl = left.a * y + left.b, xr = right.a * y + right.b;
    const m = (curveR[i] - curveL[i]) / (xr - xl);
    if (!(m > 0.5 && m < 2)) return null; // 幅が半分より細い・倍より太い曲線は、使わない（何かをまちがえている）
    mul[i] = m;
    off[i] = curveL[i] - xl * m;
    if (xl - curveL[i] > padL) padL = xl - curveL[i];
    if (curveR[i] - xr > padR) padR = curveR[i] - xr;
  }
  // 行と行のあいだは、前後の行をまぜて使うので、1px ぶん余分にみておく
  return { y0: yTop, dy: 1, off, mul, padL: padL + 1, padR: padR + 1 };
}

/**
 * 画面に描く、紙の左右のふち（点の並び。上から下へ）。曲線があれば曲線に沿い、無ければ四すみを結ぶ線。
 * @returns {{ left: Array<[number, number]>, right: Array<[number, number]> }|null}
 */
export function bandSides(band, step = 6) {
  const quad = bandQuad(band);
  if (!quad) return null;
  const [tl, tr, br, bl] = quad;
  const { curveL, curveR, yTop } = band;
  if (!curveL || !curveR || curveL.length < 2) return { left: [tl, bl], right: [tr, br] };
  const n = curveL.length;
  const at = (curve, y) => {
    const i = Math.max(0, Math.min(n - 1, y - yTop));
    const i0 = Math.min(n - 2, Math.floor(i));
    return curve[i0] + (curve[i0 + 1] - curve[i0]) * (i - i0);
  };
  const side = (curve, p, q) => {
    const pts = [];
    const m = Math.max(1, Math.ceil(Math.abs(q[1] - p[1]) / step));
    for (let j = 0; j <= m; j++) { const y = p[1] + ((q[1] - p[1]) * j) / m; pts.push([at(curve, y), y]); }
    return pts;
  };
  return { left: side(curveL, tl, bl), right: side(curveR, tr, br) };
}

/**
 * 帯の四すみ（左上・右上・右下・左下）を出す。
 * はしが見えている側は、はしの線と左右のふちの交わる点（紙の本当のかど）。
 * はみ出している・隠れている側は、帯の向きに直角に切る（画面のふち・途切れた所の、少し内側）。
 * @returns {Array<[number, number]>|null}
 */
export function bandQuad(band) {
  if (!band || !band.found) return null;
  const { left, right, yTop, yBottom, widthPx, topEnd, bottomEnd } = band;
  const a = (left.a + right.a) / 2;
  const len = Math.sqrt(a * a + 1);
  const nx = 1 / len, ny = -a / len; // 帯の向きに直角（右向き）
  const inset = Math.ceil(Math.abs(a) * widthPx * 0.5) + 1;
  const cross = (yc) => {
    const cx = ((left.a * yc + left.b) + (right.a * yc + right.b)) / 2;
    const sL = ((left.a * yc + left.b) - cx) / (nx - left.a * ny);
    const sR = ((right.a * yc + right.b) - cx) / (nx - right.a * ny);
    return [[cx + sL * nx, yc + sL * ny], [cx + sR * nx, yc + sR * ny]];
  };
  // はしの線（y = c*x + d）と、ふちの線（x = a*y + b）の交わる点
  const meet = (end, side) => {
    const x = (side.a * end.b + side.b) / (1 - side.a * end.a);
    return [x, end.a * x + end.b];
  };
  const [tl, tr] = topEnd ? [meet(topEnd, left), meet(topEnd, right)] : cross(yTop + inset);
  const [bl, br] = bottomEnd ? [meet(bottomEnd, left), meet(bottomEnd, right)] : cross(yBottom - inset);
  if ((bl[1] + br[1]) / 2 - (tl[1] + tr[1]) / 2 < 4) return null;
  return [tl, tr, br, bl];
}
