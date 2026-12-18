"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";

type Room = { id: string; code: string; title: string; status: string; current_question: number; host_token?: string };
type Question = { id: string; position: number; kind: "choice" | "text"; prompt: string; options: string[]; correct_answers: string[]; image_url: string | null; option_images: (string|null)[]; time_limit: number; points: number };
type Player = { id: string; nickname: string; score: number; token?: string };
type Answer = { participant_id: string; answer: string; is_correct: boolean|null; points_awarded: number };

const normalize = (s: string) => s.normalize("NFKC").trim().toLocaleLowerCase().replace(/\s+/g, "").replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0)+0x60));

export default function Home() {
  const [mode, setMode] = useState<"home"|"host"|"player">("home");
  const [room, setRoom] = useState<Room|null>(null);
  const [player, setPlayer] = useState<Player|null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [notice, setNotice] = useState("");
  const [nickname, setNickname] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [title, setTitle] = useState("クリスマス・クイズ大会");
  const [draft, setDraft] = useState({kind:"choice" as "choice"|"text", prompt:"", options:["","","",""], correct:"1", accepted:"", image_url:"", option_images:["","","",""], time_limit:20, points:1000});
  const [textAnswer, setTextAnswer] = useState("");
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);

  const currentQuestion = useMemo(() => questions.find(q => q.position === (room?.current_question ?? -1)) ?? null, [questions, room]);
  const myAnswer = answers.find(a => a.participant_id === player?.id);

  const refresh = useCallback(async (r = room, p = player) => {
    if (!r) return;
    const { data, error } = await supabase.rpc("quiz_get_state", {
      p_room_id: r.id, p_host_token: mode === "host" ? r.host_token : null,
      p_player_token: p?.token ?? null
    });
    if (error) { setNotice(error.message); return; }
    if (data?.room) setRoom(prev => prev ? {...prev, ...data.room} : data.room);
    setPlayers(data?.players ?? []);
    setQuestions(data?.questions ?? []);
    setAnswers(data?.answers ?? []);
  }, [room, player, mode]);

  useEffect(() => {
    if (!room) return;
    refresh(room, player);
    // RPC polling is intentionally used as the reliable cross-device sync path.
    // It avoids exposing private answer keys/tokens through public table SELECT policies.
    const timer = window.setInterval(() => refresh(), 1500);
    return () => { window.clearInterval(timer); };
  }, [room?.id, player?.id, mode, refresh]);

  const createRoom = async () => {
    setBusy(true); setNotice("");
    const {data,error} = await supabase.rpc("quiz_create_room", {p_title:title});
    setBusy(false);
    if(error) return setNotice(error.message);
    const r = data as Room;
    setRoom(r); setPlayer(null); setMode("host"); setNotice(`参加コード ${r.code} のルームを作成しました`);
    localStorage.setItem(`quiz-host-${r.id}`, r.host_token ?? "");
  };

  const joinRoom = async () => {
    setBusy(true); setNotice("");
    const {data,error} = await supabase.rpc("quiz_join_room", {p_code:joinCode.trim().toUpperCase(), p_nickname:nickname.trim()});
    setBusy(false);
    if(error) return setNotice(error.message);
    const result = data as {room:Room; player:Player};
    setRoom(result.room); setPlayer(result.player); setMode("player");
    localStorage.setItem(`quiz-player-${result.room.id}`, result.player.token ?? "");
    setNotice("参加しました！司会者の開始を待ってね 🎁");
  };

  const addQuestion = async () => {
    if(!room) return;
    if(!draft.prompt.trim()) return setNotice("問題文を入力してください");
    if(draft.kind === "choice" && (draft.options.some(x=>!x.trim()) || !draft.correct)) return setNotice("四択の選択肢と正解を入力してください");
    const correct = draft.kind === "choice" ? [draft.options[Number(draft.correct)-1]] : draft.accepted.split(/[,\n]/).map(x=>x.trim()).filter(Boolean);
    const {error} = await supabase.rpc("quiz_add_question", {
      p_room_id:room.id, p_host_token:room.host_token, p_kind:draft.kind, p_prompt:draft.prompt,
      p_options:draft.kind === "choice" ? draft.options : [], p_correct_answers:correct,
      p_image_url:draft.image_url || null, p_option_images:draft.kind === "choice" ? draft.option_images.map(x=>x||null) : [],
      p_time_limit:Number(draft.time_limit), p_points:Number(draft.points)
    });
    if(error) return setNotice(error.message);
    setDraft({...draft,prompt:"",options:["","","",""],accepted:"",image_url:"",option_images:["","","",""]});
    setNotice("問題を追加しました！");
    await refresh();
  };

  const startGame = async () => {
    if(!room) return;
    const {error}=await supabase.rpc("quiz_host_start", {p_room_id:room.id,p_host_token:room.host_token});
    if(error) setNotice(error.message); else refresh();
  };
  const nextQuestion = async () => {
    if(!room) return;
    const {error}=await supabase.rpc("quiz_host_next", {p_room_id:room.id,p_host_token:room.host_token});
    if(error) setNotice(error.message); else refresh();
  };
  const submit = async (value:string) => {
    if(!room || !player || !currentQuestion) return;
    const {error}=await supabase.rpc("quiz_submit_answer", {p_room_id:room.id,p_player_token:player.token,p_answer:value});
    if(error) setNotice(error.message); else {setNotice("回答を送信しました！"); refresh();}
  };
  const grade = async (participantId:string, points:number) => {
    if(!room) return;
    const {error}=await supabase.rpc("quiz_host_grade", {p_room_id:room.id,p_host_token:room.host_token,p_participant_id:participantId,p_points:points});
    if(error) setNotice(error.message); else refresh();
  };

  const upload = async (file:File|null, target:"question"|"option", index=0) => {
    if(!file || !room) return;
    const ext = file.name.split(".").pop()?.replace(/[^a-zA-Z0-9]/g,"") || "jpg";
    const path = `${room.id}/${crypto.randomUUID()}.${ext}`;
    const {error}=await supabase.storage.from("quiz-images").upload(path,file,{upsert:false});
    if(error) return setNotice(`画像アップロード: ${error.message}`);
    const {data}=supabase.storage.from("quiz-images").getPublicUrl(path);
    if(target==="question") setDraft(d=>({...d,image_url:data.publicUrl}));
    else setDraft(d=>({...d,option_images:d.option_images.map((v,i)=>i===index?data.publicUrl:v)}));
  };

  const ranking = [...players].sort((a,b)=>b.score-a.score);
  return <main className="shell">
    <div className="snow">❄ ✦ ❄ ✧ ❄ ✦ ❄</div>
    <header><div className="eyebrow">✦ HOLIDAY SPECIAL ✦</div><h1>🎄 Holly Jolly<br/><span>Quiz Night</span></h1><p>みんなで参加！クリスマスクイズ大会</p></header>
    {notice && <div className="notice" role="status">{notice}</div>}
    {mode==="home" && <section className="panel home">
      <h2>🎁 大会に参加しよう</h2>
      <div className="homegrid">
        <div className="subpanel"><h3>🎅 司会者</h3><label>大会タイトル<input value={title} onChange={e=>setTitle(e.target.value)} /></label><button disabled={busy} onClick={createRoom}>ルームを作成</button></div>
        <div className="subpanel"><h3>🧑‍🎄 参加者</h3><label>参加コード<input value={joinCode} onChange={e=>setJoinCode(e.target.value.toUpperCase())} maxLength={6} placeholder="6桁のコード"/></label><label>ニックネーム<input value={nickname} onChange={e=>setNickname(e.target.value)} maxLength={20} placeholder="サンタさん"/></label><button className="green" disabled={busy || !joinCode || !nickname.trim()} onClick={joinRoom}>大会に参加</button></div>
      </div>
      <p className="small">司会者がルームを作成したら、参加コードをみんなに共有してね。</p>
    </section>}
    {mode==="host" && room && <section className="panel">
      <div className="roomhead"><div><div className="eyebrow">HOST CONTROL</div><h2>{room.title}</h2></div><div className="codebox"><small>参加コード</small><strong>{room.code}</strong></div></div>
      <div className="toolbar"><button className="ghost" onClick={()=>{navigator.clipboard?.writeText(`${location.origin} / 参加コード: ${room.code}`);setNotice("参加コードをコピーしました");}}>コードをコピー</button><button className="ghost" onClick={()=>{setMode("home");setRoom(null);}}>ホームへ</button></div>
      <div className="two">
        <div className="subpanel"><h3>📝 問題を追加</h3>
          <label>問題形式<select value={draft.kind} onChange={e=>setDraft(d=>({...d,kind:e.target.value as "choice"|"text"}))}><option value="choice">四択問題</option><option value="text">筆記問題</option></select></label>
          <label>問題文<textarea value={draft.prompt} onChange={e=>setDraft(d=>({...d,prompt:e.target.value}))} placeholder="サンタクロースの出身地は？"/></label>
          <label>問題画像<input type="file" accept="image/*" onChange={e=>upload(e.target.files?.[0]??null,"question")}/></label>
          {draft.image_url && <img className="preview" src={draft.image_url}/>}
          {draft.kind==="choice" ? <>{draft.options.map((v,i)=><div className="optionedit" key={i}><label>選択肢 {i+1}<input value={v} onChange={e=>setDraft(d=>({...d,options:d.options.map((x,j)=>i===j?e.target.value:x)}))}/></label><label>選択肢画像<input type="file" accept="image/*" onChange={e=>upload(e.target.files?.[0]??null,"option",i)}/></label>{draft.option_images[i]&&<img className="tinyimg" src={draft.option_images[i]}/>}</div>)}<label>正解<select value={draft.correct} onChange={e=>setDraft(d=>({...d,correct:e.target.value}))}><option value="">選択</option>{[1,2,3,4].map(n=><option value={n} key={n}>{n}番</option>)}</select></label></> : <label>正解として認める語句（カンマまたは改行区切り）<textarea value={draft.accepted} onChange={e=>setDraft(d=>({...d,accepted:e.target.value}))} placeholder="北極, きたきょく"/></label>}
          <div className="inline"><label>制限時間（秒）<input type="number" min="5" max="180" value={draft.time_limit} onChange={e=>setDraft(d=>({...d,time_limit:Number(e.target.value)}))}/></label><label>基本点<input type="number" min="0" value={draft.points} onChange={e=>setDraft(d=>({...d,points:Number(e.target.value)}))}/></label></div>
          <button onClick={addQuestion}>＋ 問題を登録</button>
        </div>
        <div className="subpanel"><h3>🎤 大会進行</h3><p>登録済み：<b>{questions.length}</b> 問</p><p>参加者：<b>{players.length}</b> 人</p>
          {room.status==="lobby" ? <button disabled={!questions.length} onClick={startGame}>▶ 大会スタート</button> : <><div className="livequestion"><small>現在の問題</small><h3>{currentQuestion ? `${currentQuestion.position+1}. ${currentQuestion.prompt}` : "大会終了！"}</h3>{currentQuestion?.image_url&&<img className="preview" src={currentQuestion.image_url}/>}<p>回答数：{answers.length} / {players.length}</p></div><button onClick={nextQuestion}>{currentQuestion ? "次の問題へ →" : "ランキングを確認"}</button></>}
          <h3>🏆 ランキング</h3><ol className="ranking">{ranking.map((p,i)=><li key={p.id}><span>{i+1}. {p.nickname}</span><b>{p.score.toLocaleString()} pt</b></li>)}</ol>
        </div>
      </div>
      {currentQuestion?.kind==="text" && <div className="subpanel"><h3>✍️ 筆記回答の採点</h3>{players.map(p=>{const a=answers.find(x=>x.participant_id===p.id);return <div className="grade" key={p.id}><span><b>{p.nickname}</b>：{a?.answer ?? "未回答"}</span><button className="smallbtn" onClick={()=>grade(p.id, currentQuestion.points)}>＋正解点</button><button className="smallbtn ghost" onClick={()=>grade(p.id,0)}>0点</button></div>})}</div>}
    </section>}
    {mode==="player" && room && player && <section className="panel">
      <div className="roomhead"><div><div className="eyebrow">PLAYER LOUNGE</div><h2>ようこそ、{player.nickname} さん！</h2></div><div className="score"><small>あなたの得点</small><strong>{players.find(p=>p.id===player.id)?.score ?? 0} pt</strong></div></div>
      {!currentQuestion ? <div className="waiting"><div className="big">🎁</div><h2>{room.status==="finished"?"大会終了！":"司会者の開始を待っています…"}</h2><p>スクリーンを見ながら待っていてね。</p></div> : <div className="questionarea"><div className="eyebrow">QUESTION {currentQuestion.position+1}</div><h2>{currentQuestion.prompt}</h2>{currentQuestion.image_url&&<img className="questionimage" src={currentQuestion.image_url}/>}
        {myAnswer ? <div className="submitted">🎄 回答済み！司会者の進行を待ってね。</div> : currentQuestion.kind==="choice" ? <div className="choices">{currentQuestion.options.map((o,i)=><button key={i} className={`choice c${i}`} onClick={()=>submit(o)}>{currentQuestion.option_images?.[i]&&<img src={currentQuestion.option_images[i]!}/>}<b>{["A","B","C","D"][i]}</b>{o}</button>)}</div> : <div className="answerbox"><textarea value={textAnswer} onChange={e=>setTextAnswer(e.target.value)} placeholder="答えを入力してね"/><button disabled={!textAnswer.trim()} onClick={()=>submit(textAnswer)}>回答する</button></div>}
      </div>}
      <h3>🏆 現在のランキング</h3><ol className="ranking">{ranking.map((p,i)=><li key={p.id}><span>{i+1}. {p.nickname}</span><b>{p.score.toLocaleString()} pt</b></li>)}</ol>
    </section>}
    <footer>MADE WITH ✦ CHRISTMAS SPIRIT <span>❄</span></footer>
  </main>;
}
