// Offline holdout. Each call builds fresh synthetic items and derives the references locally.
export function holdout() {
  const tasks = [];
  const add = (id, level, question, expected) =>
    tasks.push({ id, domain: id.split('-')[0], level, question, expected });
  const sum = values => values.reduce((a, b) => a + b, 0);
  const pad = n => String(n).padStart(2, '0');
  const clock = t => pad(Math.floor(t / 60) % 24) + ':' + pad(t % 60);
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  function orders(codes) {
    if (!codes.length) return [''];
    return [...codes].flatMap(c => orders(codes.replace(c, '')).map(tail => c + tail));
  }

  {
    const wash = (4 - 1) * 46 + 5 * 32;
    const discount = Math.floor(wash / 120) * 15;
    const bags = (7 - 5) * 8;
    add('ledger-7', 'routine',
      '民宿送洗毛毯 4 条、外套 5 件，单价分别为 46 元、32 元。洗衣店承认其中一条毛毯未洗净，免掉这一条的洗涤费。免单后洗涤费每满 120 元减 15 元，可累计。民宿还借了 7 个周转袋，结账前归还 5 个，每个未还的袋子收 8 元，袋费不参与满减。下单时已付 90 元定金，结账时全额抵扣，不影响满减门槛。没有其他费用。请给出免单后满减前的洗涤费 wash、满减优惠总额 discount、袋费 bags 和最终还需支付的金额 due，均为整数元。',
      { wash, discount, bags, due: wash - discount + bags - 90 });
  }

  {
    const usage = 4736 - 4669;
    const waterFen = sum(Array.from({ length: usage }, (_, i) => i < 25 ? 218 : i < 55 ? 304 : 465));
    const drainFen = (usage - 13) * 87;
    add('ledger-8', 'routine',
      '花圃本月总水表起止读数为 4669、4736 立方米，无换表或回零。供水费按本月总用量分段累加，前 25 立方米每立方米 218 分，第 26 至 55 立方米每立方米 304 分，超过 55 的部分每立方米 465 分。总表用量中含独立分表测得的 13 立方米灌溉用水。灌溉照收供水费，其余用水除供水费外每立方米另收 87 分排水费。每月另收一次固定表费 640 分。请给出总用水量 usage（整数立方米）、供水费 waterFen、排水费 drainFen 和含表费的账单总额 totalFen，金额均为整数分。',
      { usage, waterFen, drainFen, totalFen: waterFen + drainFen + 640 });
  }

  {
    const counts = [13847 - 426, 12709 - 358 - 162, 9644 - 209];
    const base = counts.map(n => Math.min(n, 10000) * 3 + Math.max(0, n - 10000) * 5);
    const shareFen = base.map(n => Math.floor(n * 37 / 100));
    const bonusFen = counts.filter(n => n >= 12000).length * 850;
    const grossFen = sum(shareFen) + bonusFen;
    add('ledger-9', 'moderate',
      '播客制作人核算三档节目的月度分成。节目甲、乙、丙原始播放量依次为 13847、12709、9644 次，其中无效播放分别为 426、358、209 次。复查发现乙还有 162 次无效播放，和原数不重叠。各节目独立计价，有效播放前 10000 次每次产生 3 分收入，超出部分每次产生 5 分。制作人拿每档节目收入的 37%，分别向下取整到分。每档有效播放达到 12000 次的节目再给制作人 850 分奖金，奖金不参与分成。三档合计另扣一次剪辑费 4300 分。请给出三档有效播放总次数 plays、按甲乙丙顺序排列的各档分成整数分数组 shareFen（不含奖金）、奖金总额 bonusFen、扣费前含奖金总额 grossFen 和扣费后实得 netFen，金额均为整数分。',
      { plays: sum(counts), shareFen, bonusFen, grossFen, netFen: grossFen - 4300 });
  }

  {
    const start = 23 * 60 + 38;
    const end = start + 17 + 36 + 12 + 29;
    const deadline = 1440 + 75;
    add('schedule-7', 'routine',
      '舞台组在 3 月 31 日 23:38 开始撤场，先用 17 分钟清点灯具，再用 36 分钟拆架。随后必须停工 12 分钟等待空车，车到后装车 29 分钟。各段依次紧接，装车结束即为撤场完成。场馆要求最晚在 4 月 1 日 01:15 完成，恰好按时也算达标。按同一当地时间连续计算，无时钟调整。请给出完成日期 date（MM-DD）、完成时刻 finish（24 小时制 HH:mm）、从开始到完成的总分钟数 elapsed（含停工），以及完成时距期限还剩几分钟 spare（逾期填 0）。',
      { date: end >= 1440 ? '04-01' : '03-31', finish: clock(end), elapsed: end - start, spare: Math.max(0, deadline - end) });
  }

  {
    const overlaps = [];
    for (let a = 5; a < 180; a += 21) {
      for (let b = 9; b < 180; b += 27) {
        if (b === 63) continue;
        const start = Math.max(a, b);
        const end = Math.min(a + 10, b + 11, 180);
        if (start < end) overlaps.push({ start, duration: end - start });
      }
    }
    const longest = Math.max(...overlaps.map(o => o.duration));
    const first = overlaps.find(o => o.duration === longest).start;
    add('schedule-8', 'moderate',
      '温室要核对两台泵同时运行的时段。甲泵今天首次于 06:05 启动，之后每隔 21 分钟启动一次，每次运行 10 分钟。乙泵首次于 06:09 启动，之后每隔 27 分钟启动一次，每次运行 11 分钟。间隔均按两次启动时刻之差计算。乙泵跳过原定 07:03 的一次，后续启动时刻不变。只统计 06:00 至 09:00 窗口内的部分，跨出窗口要截短。一台停止时另一台才启动不算同时运行。请给出同时运行的连续时段数 count、这些时段合计分钟数 minutes、最长一段的分钟数 longest，以及最长一段的开始时刻 start（HH:mm，并列取最早）。',
      { count: overlaps.length, minutes: sum(overlaps.map(o => o.duration)), longest, start: clock(360 + first) });
  }

  {
    const options = [];
    const returns = [13 * 60 + 5, 14 * 60 + 15, 15 * 60 + 25, 16 * 60 + 10];
    for (const leave of [9 * 60 + 50, 10 * 60 + 35, 11 * 60 + 20, 12 * 60 + 20]) {
      const arrival = leave + 38;
      for (const back of returns) {
        const stay = back - 12 - arrival;
        const finish = back + 43;
        if (stay >= 135 && finish <= 16 * 60 + 8) options.push({ leave, back, stay, finish });
      }
    }
    const best = options.sort((a, b) => b.leave - a.leave || a.back - b.back)[0];
    add('schedule-9', 'moderate',
      '岛上测绘队当天从岸边乘船往返一次。去程开船时刻有 09:50、10:35、11:20、12:20，航行 38 分钟。回程原有 13:05、14:15、15:00、16:10 四班，其中 15:00 班改到 15:25，其他不变。返航耗时 43 分钟。去程到岛即可开工，回程必须提前 12 分钟停止测绘并开始登船。要求可连续测绘至少 135 分钟，最晚 16:08 回到岸边，两项均含边界。除这些限制外任意两班去回程都可搭配。先选去程最晚的可行方案，再选其中回程最早者。请给出全部可行去回程组合数 count、所选去程开船时间 leave、回程开船时间 back、回到岸边时间 finish（三项为 HH:mm），以及所选组合可用于测绘的最大分钟数 stay。',
      { count: options.length, leave: clock(best.leave), back: clock(best.back), finish: clock(best.finish), stay: best.stay });
  }

  {
    const north = new Set([23, 16, 18, 23, 41, 35, 12]);
    const south = new Set([35, 16, 27, 18, 48, 35, 14]);
    south.delete(18);
    south.add(12);
    const all = [...new Set([...north, ...south])].sort((a, b) => a - b);
    const both = all.filter(n => north.has(n) && south.has(n));
    const onlySouth = all.filter(n => !north.has(n));
    add('tables-7', 'routine',
      '自然观察营用营员编号汇总南北两个观测点的打卡情况。同一人在同一点多次打卡只算一次。北点依次记录 23、16、18、23、41、35、12，南点依次记录 35、16、27、18、48、35、14。核查发现南点那条 18 是误录，实际到场的是 12，北点记录无误。营员编号均为整数。请给出至少到过一个点的不同营员总数 people、两个点都到过的编号数组 both、只到过南点的编号数组 onlySouth（两数组均按数值升序）和只到过一个点的总人数 single。',
      { people: all.length, both, onlySouth, single: all.length - both.length });
  }

  {
    const lots = [['K', 240, 9], ['L', 175, 7], ['M', 300, 10], ['N', 125, 5], ['P', 200, 11]];
    const accepted = lots.filter(([, n, bad]) => bad * 100 <= n * 4);
    const good = accepted.map(([, n, bad]) => n - bad);
    add('tables-8', 'routine',
      '织带厂验收五批产品。批号 K、L、M、N、P 送检卷数依次为 240、175、300、125、200，初检发现的瑕疵卷数依次为 9、7、14、5、11。复检确认 M 批有 4 卷被误判为瑕疵，现恢复为合格卷，其他不变。以每批瑕疵卷数除以该批送检卷数，比例不超过 4% 的批次予以接收，不对比例取整。接收批次只入库合格卷，未接收批次整批退回。请给出接收的批号数组 accepted（按字母升序）、实际入库总卷数 stored、整批退回的总卷数 returned 和入库卷数最多的批号 largest（并列取字母序最小者）。',
      { accepted: accepted.map(([code]) => code), stored: sum(good),
        returned: sum(lots.filter(row => !accepted.includes(row)).map(([, n]) => n)),
        largest: accepted[good.indexOf(Math.max(...good))][0] });
  }

  {
    const standings = [...'ABCD'].map(code => ({ code, points: 0, goals: 0, diff: 0 }));
    const games = [['A', 'B', 2, 1], ['C', 'D', 3, 0], ['D', 'A', 2, 2],
      ['B', 'C', 3, 1], ['A', 'C', 0, 1], ['D', 'B', 1, 1]];
    for (const team of standings) {
      for (const [home, away, h, a] of games) {
        if (home !== team.code && away !== team.code) continue;
        const scored = home === team.code ? h : a;
        const conceded = home === team.code ? a : h;
        team.goals += scored;
        team.diff += scored - conceded;
        team.points += scored > conceded ? 3 : scored === conceded ? 1 : 0;
      }
    }
    standings.sort((a, b) => b.points - a.points || b.diff - a.diff || b.goals - a.goals || compare(a.code, b.code));
    add('tables-9', 'moderate',
      '四支校队进行足球单循环赛。每场按在前队伍和在后队伍的进球数依次记分。赛果为 A 对 B 2 比 1，C 对 D 3 比 0，D 对 A 2 比 2，B 对 C 2 比 1，A 对 C 0 比 1，D 对 B 1 比 1。裁判随后将 B 对 C 更正为 3 比 1，替代原结果。胜方积 3 分，负方 0 分，平局双方各 1 分。按积分、净胜球、进球数依次从高到低排名，仍相同按队伍字母升序。净胜球为本队全部进球减全部失球。请给出队伍代码数组 ranking、积分整数数组 points、净胜球整数数组 diff，三个数组都按最终排名从第一到第四排列，另给出全部比赛双方总进球数 goals。',
      { ranking: standings.map(t => t.code), points: standings.map(t => t.points),
        diff: standings.map(t => t.diff), goals: sum(standings.map(t => t.goals)) });
  }

  {
    const samples = [['R', 8, 7, 9, 8, 9], ['S', 9, 9, 6, 7, 9],
      ['T', 8, 8, 7, 9, 8], ['U', 10, 7, 9, 8, 8], ['V', 9, 10, 10, 9, 9]];
    const ranked = samples.filter(([code]) => code !== 'V').map(([code, ...votes]) => {
      votes.sort((a, b) => a - b);
      return { code, score: sum(votes.slice(1, -1)), lowest: votes[0] };
    }).sort((a, b) => b.score - a.score || b.lowest - a.lowest || compare(a.code, b.code));
    add('decision-7', 'routine',
      '茶样盲评，每个茶样获五位评委的整数分。R 得 8、7、9、8、9，S 得 9、9、6、7、9，T 得 8、8、7、9、8，U 得 10、7、9、8、8，V 得 9、10、10、9、9。封签核验发现 V 不符合参评条件，取消资格。每个有效茶样去掉一个最高分和一个最低分，即使有并列也各只去掉一个，余下三分相加。按总分降序排名，若并列，原始五分中最低分较高的在前，仍同则按代码字母升序。前两名晋级。请给出全部有效茶样的排名代码数组 ranking、对应的总分整数数组 scores 和晋级代码数组 finalists，均按排名从前到后排列。',
      { ranking: ranked.map(t => t.code), scores: ranked.map(t => t.score), finalists: ranked.slice(0, 2).map(t => t.code) });
  }

  {
    const possible = orders('ABCDE').filter(line => line.includes('AC') &&
      line.indexOf('D') < line.indexOf('B') && Math.abs(line.indexOf('B') - line.indexOf('E')) === 2);
    const final = possible.filter(line => !line.startsWith('A'));
    if (final.length !== 1) throw Error('Ambiguous booth assignment');
    const line = final[0];
    add('decision-8', 'moderate',
      '艺术市集复原五个摊位的排布。摊位从左到右编号 1 至 5，摊主 A、B、C、D、E 每人恰占一个，互不重复。最初只有三条可靠线索。C 紧挨在 A 的右边，D 在 B 的左边但不一定紧挨，B 与 E 之间恰好隔着一个摊位。后来找到一张照片，只新增一条可靠线索，A 不在 1 号位。请给出仅依据最初三条线索的排布总数 before、加入照片线索后的排布总数 after、最终从左到右的摊主代码数组 order，以及最终 B 的左右相邻摊主代码数组 neighbors（按先左后右排列）。',
      { before: possible.length, after: final.length, order: [...line],
        neighbors: [line[line.indexOf('B') - 1], line[line.indexOf('B') + 1]] });
  }

  {
    const edges = { SA: 4, SB: 6, SC: 3, SD: 5, AB: 5, AC: 8, AD: 3, BC: 2, BD: 8, CD: 5 };
    const routes = orders('ABCD').filter(s => !s.startsWith('D') && s.indexOf('A') < s.indexOf('C'))
      .map(order => {
        const path = 'S' + order + 'S';
        const legs = [...path.slice(1)].map((v, i) => edges[path[i] + v] ?? edges[v + path[i]]);
        return { order, minutes: sum(legs), longest: Math.max(...legs) };
      }).sort((a, b) => a.minutes - b.minutes || a.longest - b.longest || compare(a.order, b.order));
    const best = routes[0];
    add('decision-9', 'moderate',
      '巡展讲解员从大厅 S 出发，按某一顺序各参观一次 A、B、C、D 四厅，最后返回 S。相邻两站只走直达通道，不经其他厅或大厅绕行。双向直达步行分钟数为 SA 4、SB 6、SC 3、SD 5、AB 5、AC 8、AD 3、BC 2、BD 8、CD 5。A 必须在 C 之前参观，D 不能是首个参观的厅，此外没有限制。只计步行，含出发与返回两段。先选总分钟数最少的路线，若并列再选最长单段分钟数最小者，仍同则选四厅顺序拼成的字符串中字典序最小者。请给出符合参观限制的全部路线数 count、其中总分钟数最少的路线数 ties（应用后续规则前）、最终四厅顺序代码数组 order（不含 S）、总分钟数 minutes 和最长单段分钟数 longest。',
      { count: routes.length, ties: routes.filter(r => r.minutes === best.minutes).length,
        order: [...best.order], minutes: best.minutes, longest: best.longest });
  }

  return tasks;
}
