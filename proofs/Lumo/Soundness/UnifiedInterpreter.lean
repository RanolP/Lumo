import Lumo.Soundness.UnifiedDeterminism

set_option linter.unusedSimpArgs false

/-! An executable one-step function for the unified calculus, proved to agree with `Step`:
every result it returns is a `Step`, and it returns a result whenever some `Step` exists. -/
namespace Lumo.Soundness.Unified

/-! Value normalization (`ValueEval`) as a function. -/

/- No `unroll` outside thunks: `ValueEval` leaves exactly these values unchanged. -/
mutual
def Val.normal : Val → Bool
  | .tuple vs => Vals.normal vs
  | .roll _ _ v => v.normal
  | .unroll _ => false
  | _ => true
def Vals.normal : List Val → Bool
  | [] => true
  | v :: vs => v.normal && Vals.normal vs
end

mutual
def Val.eval? : Val → Option Val
  | .tuple vs => (Vals.eval? vs).map .tuple
  | .roll x t v => (v.eval?).map (.roll x t)
  | .unroll v => match v.eval? with
    | some (.roll _ _ w) => some w
    | _ => none
  | v => some v
def Vals.eval? : List Val → Option (List Val)
  | [] => some []
  | v :: vs => match v.eval?, Vals.eval? vs with
    | some w, some ws => some (w :: ws)
    | _, _ => none
end

mutual
theorem Val.eval?_sound : ∀ {v w : Val}, v.eval? = some w → ValueEval v w
  | .var _, _, h => by simp [Val.eval?] at h; subst h; exact .var
  | .tag _, _, h => by simp [Val.eval?] at h; subst h; exact .tag
  | .tuple vs, _, h => by
    simp [Val.eval?] at h
    obtain ⟨ws, h1, rfl⟩ := h
    exact .tuple (Vals.eval?_sound h1)
  | .thunk _, _, h => by simp [Val.eval?] at h; subst h; exact .thunk
  | .roll _ _ v, _, h => by
    simp [Val.eval?] at h
    obtain ⟨w, h1, rfl⟩ := h
    exact .roll (Val.eval?_sound h1)
  | .unroll v, w, h => by
    simp only [Val.eval?] at h
    split at h
    · rename_i w' hv
      cases h
      exact .unroll (Val.eval?_sound hv)
    · cases h
  | .cap _ _ _, _, h => by simp [Val.eval?] at h; subst h; exact .cap
theorem Vals.eval?_sound : ∀ {vs ws : List Val}, Vals.eval? vs = some ws → ValuesEval vs ws
  | [], _, h => by simp [Vals.eval?] at h; subst h; exact .nil
  | v :: vs, ws, h => by
    simp only [Vals.eval?] at h
    split at h
    · rename_i w ws' hv hvs
      cases h
      exact .cons (Val.eval?_sound hv) (Vals.eval?_sound hvs)
    · cases h
end

theorem Val.eval?_complete (h : ValueEval v w) : v.eval? = some w := by
  induction h using ValueEval.rec (motive_2 := fun vs ws _ => Vals.eval? vs = some ws)
  all_goals simp_all [Val.eval?, Vals.eval?]

theorem Vals.eval?_complete (h : ValuesEval vs ws) : Vals.eval? vs = some ws := by
  induction vs generalizing ws with
  | nil => cases h; rfl
  | cons v vs ih => cases h with
    | cons hv hvs => simp [Vals.eval?, Val.eval?_complete hv, ih hvs]

theorem Val.normal_result (h : ValueEval v w) : w.normal = true := by
  induction h using ValueEval.rec (motive_2 := fun _ ws _ => Vals.normal ws = true)
  all_goals simp_all [Val.normal, Vals.normal]

mutual
theorem Val.eval_normal : ∀ {v : Val}, v.normal = true → v.eval? = some v
  | .var _, _ => rfl
  | .tag _, _ => rfl
  | .tuple vs, h => by
    simp only [Val.normal] at h
    simp [Val.eval?, Vals.eval_normal h]
  | .thunk _, _ => rfl
  | .roll _ _ v, h => by
    simp only [Val.normal] at h
    simp [Val.eval?, Val.eval_normal h]
  | .unroll _, h => by simp [Val.normal] at h
  | .cap _ _ _, _ => rfl
theorem Vals.eval_normal : ∀ {vs : List Val}, Vals.normal vs = true → Vals.eval? vs = some vs
  | [], _ => rfl
  | v :: vs, h => by
    simp only [Vals.normal, Bool.and_eq_true] at h
    simp [Vals.eval?, Val.eval_normal h.1, Vals.eval_normal h.2]
end

theorem Vals.normal_result (h : ValuesEval vs ws) : Vals.normal ws = true := by
  induction vs generalizing ws with
  | nil => cases h; rfl
  | cons v vs ih => cases h with
    | cons hv hvs => simp [Vals.normal, Val.normal_result hv, ih hvs]

/-- A value changes under `ValueEval` exactly when it is not normal. -/
theorem Val.changes_iff (h : ValueEval v w) : v ≠ w ↔ v.normal = false := by
  constructor
  · intro hne
    cases hn : v.normal
    · rfl
    · exact absurd (Option.some.inj ((Val.eval_normal hn).symm.trans (Val.eval?_complete h))) hne
  · intro hn heq
    subst heq
    rw [Val.normal_result h] at hn
    cases hn

theorem Vals.changes_iff (h : ValuesEval vs ws) : vs ≠ ws ↔ Vals.normal vs = false := by
  constructor
  · intro hne
    cases hn : Vals.normal vs
    · rfl
    · exact absurd (Option.some.inj ((Vals.eval_normal hn).symm.trans (Vals.eval?_complete h))) hne
  · intro hn heq
    subst heq
    rw [Vals.normal_result h] at hn
    cases hn

/-! Pattern matching as a function. -/

mutual
def matchPat : Pat → Val → Option (List Val)
  | .tag t, .tag t' => if t = t' then some [] else none
  | .capture, v => some [v]
  | .tuple ps, .tuple vs => matchFields ps vs
  | _, _ => none
def matchFields : List Pat → List Val → Option (List Val)
  | [], [] => some []
  | p :: ps, v :: vs => match matchPat p v, matchFields ps vs with
    | some xs, some ys => some (xs ++ ys)
    | _, _ => none
  | _, _ => none
end

mutual
theorem matchPat_sound : ∀ {p : Pat} {v : Val} {xs : List Val}, matchPat p v = some xs → Matches p v xs
  | .tag t, .tag t', xs, h => by
    simp [matchPat] at h; obtain ⟨rfl, rfl⟩ := h; exact .tag
  | .capture, v, xs, h => by simp [matchPat] at h; subst h; exact .capture
  | .tuple ps, .tuple vs, xs, h => by simp only [matchPat] at h; exact .tuple (matchFields_sound h)
  | .tag _, .var _, _, h | .tag _, .tuple _, _, h | .tag _, .thunk _, _, h | .tag _, .roll _ _ _, _, h
  | .tag _, .unroll _, _, h | .tag _, .cap _ _ _, _, h => by simp [matchPat] at h
  | .tuple _, .var _, _, h | .tuple _, .tag _, _, h | .tuple _, .thunk _, _, h | .tuple _, .roll _ _ _, _, h
  | .tuple _, .unroll _, _, h | .tuple _, .cap _ _ _, _, h => by simp [matchPat] at h
theorem matchFields_sound : ∀ {ps : List Pat} {vs xs : List Val}, matchFields ps vs = some xs → MatchFields ps vs xs
  | [], [], xs, h => by simp [matchFields] at h; subst h; exact .nil
  | p :: ps, v :: vs, xs, h => by
    simp only [matchFields] at h
    split at h
    · rename_i a b hp hps
      cases h
      exact .cons (matchPat_sound hp) (matchFields_sound hps)
    · cases h
  | [], _ :: _, _, h | _ :: _, [], _, h => by simp [matchFields] at h
end

theorem matchPat_complete (h : Matches p v xs) : matchPat p v = some xs := by
  induction h using Matches.rec (motive_2 := fun ps vs xs _ => matchFields ps vs = some xs)
  all_goals simp_all [matchPat, matchFields]

def firstMatch (v : Val) : List (Pat × Comp) → Option (Pat × Comp × List Val)
  | [] => none
  | (pat, b) :: bs => match matchPat pat v with
    | some xs => some (pat, b, xs)
    | none => firstMatch v bs

theorem firstMatch_sound : ∀ {bs : List (Pat × Comp)}, firstMatch v bs = some (pat, b, xs) →
    ∃ pre post, bs = pre ++ (pat, b) :: post ∧
      (∀ p body, (p, body) ∈ pre → ¬ ∃ caps, Matches p v caps) ∧ Matches pat v xs
  | [], h => by simp [firstMatch] at h
  | (pat', b') :: bs, h => by
    simp only [firstMatch] at h
    split at h
    · rename_i ys hm
      cases h
      exact ⟨[], bs, rfl, by simp, matchPat_sound hm⟩
    · rename_i hm
      obtain ⟨pre, post, rfl, hpre, hmatch⟩ := firstMatch_sound h
      refine ⟨(pat', b') :: pre, post, rfl, ?_, hmatch⟩
      intro p body hmem ⟨caps, hc⟩
      rcases List.mem_cons.mp hmem with he | hmem
      · cases he; rw [matchPat_complete hc] at hm; cases hm
      · exact hpre p body hmem ⟨caps, hc⟩

theorem firstMatch_complete (hpre : ∀ p body, (p, body) ∈ pre → ¬ ∃ caps, Matches p v caps)
    (hm : Matches pat v xs) : firstMatch v (pre ++ (pat, b) :: post) = some (pat, b, xs) := by
  induction pre with
  | nil => simp [firstMatch, matchPat_complete hm]
  | cons q pre ih =>
    obtain ⟨p', b'⟩ := q
    have hq : matchPat p' v = none := by
      cases h : matchPat p' v with
      | none => rfl
      | some ys => exact absurd ⟨ys, matchPat_sound h⟩ (hpre p' b' List.mem_cons_self)
    simp only [List.cons_append, firstMatch, hq]
    exact ih fun p body hmem => hpre p body (List.mem_cons_of_mem _ hmem)

def casePattern? : Pat → Bool
  | .capture => false
  | _ => true

theorem casePattern?_iff : casePattern? p = true ↔ CasePattern p := by
  cases p <;> simp [casePattern?] <;> first | exact .tag | exact .tuple | intro h; cases h

/-! The one-step function. -/

def capRefs? : List Val → Option Effects.EffectSet
  | [] => some []
  | .cap l a c :: vs => (capRefs? vs).map (Effects.CapRef.local l a c :: ·)
  | _ => none

def ready? (l : Nat) : List Binding → Option (List Clause)
  | [] => some []
  | .mk ns (.handler _ cs) :: bs => (ready? l bs).map (install l ns cs ++ ·)
  | _ => none

def freshLabel (xs : List Nat) : Nat := xs.foldr max 0 + 1

def clauseFits (a op : String) (n : Nat) : Clause → Bool
  | .mk a' op' ts _ => a' == a && op' == op && ts.length == n

/- The innermost active `perform` on boundary `l`'s capability, or `abortAt l`. -/
mutual
def escape? (l : Nat) : Comp → Option (Context × Comp)
  | .perform (.cap k a cap) op vs => if k = l then some (.hole, .perform (.cap k a cap) op vs) else none
  | .abortAt k v => if k = l then some (.hole, .abortAt k v) else none
  | .letE c b => (escape? l c).map fun (e, x) => (.letE e b, x)
  | .app c vs cs => (escape? l c).map fun (e, x) => (.app e vs cs, x)
  | .bundleApp c t => (escape? l c).map fun (e, x) => (.bundleApp e t, x)
  | .frame k ns cs c => (escape? l c).map fun (e, x) => (.frame k ns cs e, x)
  | .withE bs b => escapeBindings l [] b bs
  | _ => none
def escapeBindings (l : Nat) (done : List Binding) (body : Comp) : List Binding → Option (Context × Comp)
  | [] => none
  | .mk ns (.handler r cs) :: rest => escapeBindings l (done ++ [.mk ns (.handler r cs)]) body rest
  | .mk ns c :: rest => (escape? l c).map fun (e, x) => (.binding done ns e rest body, x)
end

def frameEscape (l : Nat) (ns : List (String × String)) (cs : List Clause) (b : Comp) : Option Comp :=
  match escape? l b with
  | some (e, .perform (.cap _ a _) op vs) => match cs.find? (clauseFits a op vs.length) with
    | some (.mk _ _ _ body) => some (.frame l ns cs (e.plug (instantiate body vs [])))
    | none => none
  | some (_, .abortAt _ v) => some (.ret v)
  | _ => none

inductive BStep where
  | done
  | stuck
  | stepped (bindings : List Binding)

mutual
def step? (p : Program) (s : Scope) (al : List Nat) : Comp → Option Comp
  | .letE (.ret v) b => some (instantiate b [v] [])
  | .letE c b => (step? p s ((Comp.letE c b).labels ++ al) c).map (.letE · b)
  | .force (.thunk c) => some c
  | .force v => if v.normal then none else (v.eval?).map .force
  | .app (.fn _ ts rs b) vs cs =>
    if vs.length = ts.length ∧ cs.length = rs.length then
      some (instantiate b vs cs)
    else none
  | .app c vs cs => (step? p s ((Comp.app c vs cs).labels ++ al) c).map (.app · vs cs)
  | .global n caps =>
    if Vals.normal caps then
      match capRefs? caps with
      | some refs => match p.declarations.find? (fun d => d.name == n && refs.map Effects.CapRef.cap == d.capabilities) with
        | some d => some (d.toFn refs)
        | none => none
      | none => none
    else (Vals.eval? caps).map (.global n)
  | .bundleApp (.bundle fs) tag => fs.lookup tag
  | .bundleApp c tag => (step? p s ((Comp.bundleApp c tag).labels ++ al) c).map (.bundleApp · tag)
  | .matchE v bs =>
    if v.normal then
      match firstMatch v bs with
      | some (pat, b, xs) => if casePattern? pat then some (instantiate b xs []) else none
      | none => none
    else (v.eval?).map (.matchE · bs)
  | .dup v b => some (instantiate b [v] [])
  | .drop _ => some (.ret (.tuple []))
  | .withE bs b => match stepBindings p s ((Comp.withE bs b).labels ++ al) bs with
    | .stepped bs' => some (.withE bs' b)
    | .stuck => none
    | .done =>
      let l := freshLabel (al ++ Scope.labels s ++ (Comp.withE bs b).labels)
      (ready? l bs).map fun cs =>
        .frame l (Bindings.names bs) cs (instantiate b (capValues l (Bindings.names bs)) [])
  | .perform v op vs => if v.normal then none else (v.eval?).map (.perform · op vs)
  | .frame _ _ _ (.ret v) => some (.ret v)
  | .frame l ns cs b => match frameEscape l ns cs b with
    | some c' => some c'
    | none => (step? p (Resource.abort l :: (capScope l ns ++ s)) ((Comp.frame l ns cs b).labels ++ al) b).map
        (.frame l ns cs ·)
  | _ => none
def stepBindings (p : Program) (s : Scope) (al : List Nat) : List Binding → BStep
  | [] => .done
  | .mk ns (.handler r cs) :: rest => match stepBindings p s al rest with
    | .stepped rest' => .stepped (.mk ns (.handler r cs) :: rest')
    | x => x
  | .mk ns c :: rest => match step? p s al c with
    | some c' => .stepped (.mk ns c' :: rest)
    | none => .stuck
end


/-! Soundness: every result of `step?` is a `Step`. -/

theorem capRefs?_sound : ∀ {vs : List Val} {refs}, capRefs? vs = some refs → CapValues vs refs
  | [], _, h => by simp [capRefs?] at h; subst h; exact .nil
  | .cap _ _ _ :: vs, _, h => by
    simp [capRefs?] at h
    obtain ⟨refs, h, rfl⟩ := h
    exact .cons (capRefs?_sound h)
  | .var _ :: _, _, h | .tag _ :: _, _, h | .tuple _ :: _, _, h | .thunk _ :: _, _, h
  | .roll _ _ _ :: _, _, h | .unroll _ :: _, _, h => by simp [capRefs?] at h

theorem ready?_sound : ∀ {bs : List Binding} {cs}, ready? l bs = some cs → Ready l bs cs
  | [], _, h => by simp [ready?] at h; subst h; exact .nil
  | .mk ns c :: bs, cs, h => by
    cases c <;> simp [ready?] at h
    obtain ⟨rest, h, rfl⟩ := h
    exact .cons (ready?_sound h)

theorem freshLabel_not_mem (xs : List Nat) : freshLabel xs ∉ xs := by
  have : ∀ x ∈ xs, x < freshLabel xs := by
    intro x hx
    unfold freshLabel
    induction xs with
    | nil => cases hx
    | cons y ys ih =>
      simp only [List.foldr_cons]
      rcases List.mem_cons.mp hx with rfl | hx
      · omega
      · have := ih hx; omega
  intro h; exact Nat.lt_irrefl _ (this _ h)

theorem lookup_mem : ∀ {fs : List (String × Comp)}, fs.lookup tag = some c → (tag, c) ∈ fs
  | [], h => by simp [List.lookup] at h
  | (t, d) :: fs, h => by
    simp only [List.lookup] at h
    split at h
    · rename_i he
      cases h
      simp at he; subst he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (lookup_mem h)

mutual
theorem escape?_sound : ∀ {c : Comp} {e x}, escape? l c = some (e, x) → Active e ∧ c = e.plug x ∧ Escapes l x
  | .perform v op vs, e, x, h => by
    cases v <;> simp [escape?] at h
    obtain ⟨rfl, rfl, rfl⟩ := h
    exact ⟨.hole, rfl, .inl ⟨_, _, _, _, rfl⟩⟩
  | .abortAt k v, e, x, h => by
    simp [escape?] at h
    obtain ⟨rfl, rfl, rfl⟩ := h
    exact ⟨.hole, rfl, .inr ⟨_, rfl⟩⟩
  | .letE c b, e, x, h => by
    simp [escape?] at h
    obtain ⟨e', h, rfl⟩ := h
    obtain ⟨he, rfl, hx⟩ := escape?_sound h
    exact ⟨.letE he, rfl, hx⟩
  | .app c vs cs, e, x, h => by
    simp [escape?] at h
    obtain ⟨e', h, rfl⟩ := h
    obtain ⟨he, rfl, hx⟩ := escape?_sound h
    exact ⟨.app he, rfl, hx⟩
  | .bundleApp c t, e, x, h => by
    simp [escape?] at h
    obtain ⟨e', h, rfl⟩ := h
    obtain ⟨he, rfl, hx⟩ := escape?_sound h
    exact ⟨.bundleApp he, rfl, hx⟩
  | .frame k ns cs c, e, x, h => by
    simp [escape?] at h
    obtain ⟨e', h, rfl⟩ := h
    obtain ⟨he, rfl, hx⟩ := escape?_sound h
    exact ⟨.frame he, rfl, hx⟩
  | .withE bs b, e, x, h => by
    simp only [escape?] at h
    obtain ⟨he, hc, hx⟩ := escapeBindings_sound (done := []) (fun _ h => by cases h) h
    exact ⟨he, hc, hx⟩
  | .var _, _, _, h | .ret _, _, _, h | .force _, _, _, h | .fn _ _ _ _, _, _, h | .global _ _, _, _, h
  | .bundle _, _, _, h | .matchE _ _, _, _, h | .dup _ _, _, _, h | .drop _, _, _, h
  | .handler _ _, _, _, h | .abort _, _, _, h => by simp [escape?] at h
theorem escapeBindings_sound : ∀ {bs : List Binding} {done e x}, HandlersDone done →
    escapeBindings l done body bs = some (e, x) →
      Active e ∧ Comp.withE (done ++ bs) body = e.plug x ∧ Escapes l x
  | [], _, _, _, _, h => by simp [escapeBindings] at h
  | .mk ns c :: rest, done, e, x, hd, h => by
    by_cases hc : ∃ r cs, c = .handler r cs
    · obtain ⟨r, cs, rfl⟩ := hc
      simp only [escapeBindings] at h
      have hd' : HandlersDone (done ++ [.mk ns (.handler r cs)]) := by
        intro b hb
        rcases List.mem_append.mp hb with hb | hb
        · exact hd b hb
        · simp at hb; subst hb; exact ⟨_, _, _, rfl⟩
      obtain ⟨he, hc, hx⟩ := escapeBindings_sound hd' h
      exact ⟨he, by simpa using hc, hx⟩
    · have : escapeBindings l done body (.mk ns c :: rest) =
          (escape? l c).map fun (e, x) => (.binding done ns e rest body, x) := by
        cases c <;> simp [escapeBindings] at hc ⊢
      rw [this] at h
      simp at h
      obtain ⟨e', h, rfl⟩ := h
      obtain ⟨he, rfl, hx⟩ := escape?_sound h
      exact ⟨.binding hd he, rfl, hx⟩
end

theorem clauseFits_mem {cs : List Clause} {cl : Clause} (h : cs.find? (clauseFits a op n) = some cl) :
    ∃ ts b, cl = .mk a op ts b ∧ Clause.mk a op ts b ∈ cs ∧ ts.length = n := by
  have hm := List.mem_of_find?_eq_some h
  have hp := List.find?_some h
  obtain ⟨a', op', ts, b⟩ := cl
  simp [clauseFits] at hp
  obtain ⟨⟨rfl, rfl⟩, hn⟩ := hp
  exact ⟨ts, b, rfl, hm, hn⟩

theorem frameEscape_sound (h : frameEscape l ns cs b = some c') :
    Step p s al (.frame l ns cs b) c' := by
  unfold frameEscape at h
  split at h
  · rename_i e a op vs _ he
    split at h
    · rename_i cl hf
      cases h
      obtain ⟨ts, body, hcl, hm, hlen⟩ := clauseFits_mem hf
      cases hcl
      obtain ⟨hact, rfl, hx⟩ := escape?_sound he
      rcases hx with ⟨_, _, _, _, hx⟩ | ⟨_, hx⟩ <;> cases hx
      exact .perform hact hm hlen.symm
    · cases h
  · rename_i e k v he
    cases h
    obtain ⟨hact, rfl, hx⟩ := escape?_sound he
    rcases hx with ⟨_, _, _, _, hx⟩ | ⟨_, hx⟩ <;> cases hx
    exact .abort hact
  · cases h

theorem step?_sound_all (p : Program) :
    (∀ s al c, ∀ c', step? p s al c = some c' → Step p s al c c') ∧
    (∀ s al bs, ∀ bs', stepBindings p s al bs = .stepped bs' →
      ∃ done ns c c' rest, HandlersDone done ∧ NotHandler c ∧ bs = done ++ .mk ns c :: rest ∧
        bs' = done ++ .mk ns c' :: rest ∧ Step p s al c c') := by
  apply step?.mutual_induct p
  all_goals intros
  all_goals (try (rename_i h; rw [step?] at h))
  all_goals (try assumption)
  case case1 => cases h; exact .letReturn
  case case2 =>
    rename_i ih _
    obtain ⟨d, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    exact Step.context (e := .letE .hole _) (.letE .hole) (ih _ h1)
  case case3 => cases h; exact .forceThunk
  case case4 => rename_i hn _; rw [ite_eq_left hn] at h; cases h
  case case5 =>
    rename_i hn _
    rw [ite_eq_right hn, Option.map_eq_some_iff] at h
    obtain ⟨w, hw, rfl⟩ := h
    have he := Val.eval?_sound hw
    exact .forceValue he ((Val.changes_iff he).mpr (by simpa using hn))
  case case6 => rename_i hl _; rw [ite_eq_left hl] at h; cases h; exact .beta hl.1 hl.2
  case case7 => rename_i hl _; rw [ite_eq_right hl] at h; cases h
  case case8 =>
    rename_i ih _
    obtain ⟨d, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    exact Step.context (e := .app .hole _ _) (.app .hole) (ih _ h1)
  case case9 =>
    rename_i hn refs hr d hd _
    simp only [ite_eq_left hn, hr, hd] at h
    cases h
    have hm := List.mem_of_find?_eq_some hd
    have hp := List.find?_some hd
    simp only [Bool.and_eq_true, beq_iff_eq] at hp
    obtain ⟨rfl, hcap⟩ := hp
    exact .global hm hcap (capRefs?_sound hr)
  case case10 => rename_i hn refs hr hd _; simp only [ite_eq_left hn, hr, hd] at h; cases h
  case case11 => rename_i hn hr _; simp only [ite_eq_left hn, hr] at h; cases h
  case case12 =>
    rename_i hn _
    rw [ite_eq_right hn, Option.map_eq_some_iff] at h
    obtain ⟨w, hw, rfl⟩ := h
    have he := Vals.eval?_sound hw
    exact .globalValues he ((Vals.changes_iff he).mpr (by simpa using hn))
  case case13 => exact .bundleApp (lookup_mem h)
  case case14 =>
    rename_i ih _
    obtain ⟨d, h1, rfl⟩ := Option.map_eq_some_iff.mp h
    exact Step.context (e := .bundleApp .hole _) (.bundleApp .hole) (ih _ h1)
  case case15 =>
    rename_i hn pat b xs hf hcp _
    simp only [ite_eq_left hn, hf, hcp, ite_true] at h
    cases h
    obtain ⟨pre, post, rfl, hpre, hm⟩ := firstMatch_sound hf
    exact .matchCase (Val.eval?_sound (Val.eval_normal hn)) rfl hpre (casePattern?_iff.mp hcp) hm
  case case16 =>
    rename_i hn pat b xs hf hcp _
    simp only [ite_eq_left hn, hf, hcp] at h
    simp at h
  case case17 => rename_i hn hf _; simp only [ite_eq_left hn, hf] at h; cases h
  case case18 =>
    rename_i hn _
    rw [ite_eq_right hn, Option.map_eq_some_iff] at h
    obtain ⟨w, hw, rfl⟩ := h
    have he := Val.eval?_sound hw
    exact .matchValue he ((Val.changes_iff he).mpr (by simpa using hn))
  case case19 => cases h; exact .dup
  case case20 => cases h; exact .drop
  case case21 =>
    rename_i hx ih _
    rw [hx] at h
    cases h
    obtain ⟨done, ns, c, c'', rest, hd, _, rfl, rfl, hs⟩ := ih _ hx
    exact Step.context (e := .binding done ns .hole rest _) (.binding hd .hole) hs
  case case22 => rename_i hx _ _; rw [hx] at h; cases h
  case case23 =>
    rename_i s al bs b hx _ _
    rw [hx] at h
    simp only [Option.map_eq_some_iff] at h
    obtain ⟨cs, hr, rfl⟩ := h
    have hf := freshLabel_not_mem (al ++ Scope.labels s ++ (Comp.withE bs b).labels)
    simp only [List.mem_append, not_or] at hf
    exact .destructure hf.1.1 hf.1.2 hf.2 (ready?_sound hr)
  case case24 => rename_i hn _; rw [ite_eq_left hn] at h; cases h
  case case25 =>
    rename_i hn _
    rw [ite_eq_right hn, Option.map_eq_some_iff] at h
    obtain ⟨w, hw, rfl⟩ := h
    have he := Val.eval?_sound hw
    exact .performValue he ((Val.changes_iff he).mpr (by simpa using hn))
  case case26 => cases h; exact .withReturn
  case case27 => rename_i hfe _; rw [hfe] at h; cases h; exact frameEscape_sound hfe
  case case28 =>
    rename_i hfe ih _
    rw [hfe, Option.map_eq_some_iff] at h
    obtain ⟨d, h1, rfl⟩ := h
    exact Step.context (e := .frame _ _ _ .hole) (.frame .hole) (ih _ h1)
  case case29 => cases h
  case case30 => rename_i h; simp [stepBindings] at h
  case case31 =>
    rename_i ns r cs rest rest' hx ih bs' h
    simp only [stepBindings, hx] at h
    cases h
    obtain ⟨done, ns', c, c', rest'', hd, hn, rfl, rfl, hs⟩ := ih _ hx
    refine ⟨.mk ns (.handler r cs) :: done, ns', c, c', rest'', ?_, hn, rfl, rfl, hs⟩
    intro b hb
    rcases List.mem_cons.mp hb with rfl | hb
    · exact ⟨_, _, _, rfl⟩
    · exact hd b hb
  case case32 =>
    rename_i hx ih bs' h
    simp only [stepBindings] at h
    generalize hq : stepBindings _ _ _ _ = q at h
    cases q <;> simp at h <;> exact (hx _ hq).elim
  case case33 =>
    rename_i ns c rest hne c' hstep ih bs' h
    rw [stepBindings.eq_3 _ _ _ _ _ _ hne, hstep] at h
    cases h
    exact ⟨[], ns, c, c', rest, (fun _ h => by cases h), (fun r cs he => hne r cs he), rfl, rfl, ih _ hstep⟩
  case case34 =>
    rename_i hne hstep ih bs' h
    rw [stepBindings.eq_3 _ _ _ _ _ _ hne, hstep] at h
    cases h

theorem step?_sound (h : step? p s al c = some c') : Step p s al c c' :=
  (step?_sound_all p).1 s al c c' h

/-! Completeness: `step?` returns a result whenever some `Step` exists. -/

theorem not_terminal_plug (he : Active e) (hc : ¬ Terminal c) : ¬ Terminal (e.plug c) := by
  cases he <;> intro h <;> simp only [Context.plug] at h <;> first | exact hc h | cases h

theorem escapeBindings_plug : ∀ {done acc : List Binding}, HandlersDone done → NotHandler c →
    escapeBindings l acc body (done ++ .mk ns c :: rest) =
      (escape? l c).map fun (e, x) => (.binding (acc ++ done) ns e rest body, x)
  | [], acc, _, hc => by
    cases c <;> simp [escapeBindings, NotHandler] at hc ⊢
  | d :: done, acc, hd, hc => by
    obtain ⟨ns', r, cs, rfl⟩ := hd d List.mem_cons_self
    simp only [List.cons_append, escapeBindings]
    rw [escapeBindings_plug (fun b hb => hd b (List.mem_cons_of_mem _ hb)) hc]
    simp

theorem escape?_plug (he : Active e) (hx : Escapes l x) : escape? l (e.plug x) = some (e, x) := by
  induction he with
  | hole => rcases hx with ⟨a, cap, op, vs, rfl⟩ | ⟨v, rfl⟩ <;> simp [Context.plug, escape?]
  | letE _ ih => simp [Context.plug, escape?, ih]
  | app _ ih => simp [Context.plug, escape?, ih]
  | bundleApp _ ih => simp [Context.plug, escape?, ih]
  | frame _ ih => simp [Context.plug, escape?, ih]
  | binding hd he ih =>
    simp only [Context.plug, escape?]
    rw [escapeBindings_plug hd (context_nonhandler he hx.notHandler), ih]
    simp

theorem frameEscape_perform (he : Active e) (hm : Clause.mk a op ts b ∈ cs) (hl : vs.length = ts.length) :
    frameEscape l ns cs (e.plug (.perform (.cap l a cap) op vs)) ≠ none := by
  unfold frameEscape
  rw [escape?_plug he (.inl ⟨_, _, _, _, rfl⟩)]
  have hs := (List.find?_isSome (p := clauseFits a op vs.length)).mpr ⟨_, hm, by simp [clauseFits, hl]⟩
  dsimp only
  cases hf : List.find? (clauseFits a op vs.length) cs with
  | none => rw [hf] at hs; cases hs
  | some cl => rcases cl with ⟨_, _, _, _⟩; simp

theorem frameEscape_abort (he : Active e) : frameEscape l ns cs (e.plug (.abortAt l v)) ≠ none := by
  unfold frameEscape
  rw [escape?_plug he (.inr ⟨_, rfl⟩)]
  simp

theorem step?_frame (hb : ∀ v, b = .ret v → False)
    (h : frameEscape l ns cs b ≠ none ∨ ∀ al, step? p (Resource.abort l :: (Unified.capScope l ns ++ s)) al b ≠ none) :
    step? p s al (.frame l ns cs b) ≠ none := by
  rw [step?.eq_16 _ _ _ _ _ _ _ hb]
  cases hf : frameEscape l ns cs b with
  | some c' => simp
  | none =>
    simp only
    rcases h with h | h
    · exact absurd hf h
    · simpa [Option.map_eq_none_iff] using h _

theorem stepBindings_plug : ∀ {done : List Binding}, HandlersDone done → NotHandler c → step? p s al c ≠ none →
    ∃ bs', stepBindings p s al (done ++ .mk ns c :: rest) = .stepped bs'
  | [], _, hc, h => by
    simp only [List.nil_append]
    rw [stepBindings.eq_3 _ _ _ _ _ _ (fun r cs he => hc r cs he)]
    cases hs : step? p s al c with
    | none => exact absurd hs h
    | some c' => exact ⟨_, rfl⟩
  | d :: done, hd, hc, h => by
    obtain ⟨ns', r, cs, rfl⟩ := hd d List.mem_cons_self
    obtain ⟨bs', hb⟩ := stepBindings_plug (rest := rest) (ns := ns) (fun b hb => hd b (List.mem_cons_of_mem _ hb)) hc h
    exact ⟨.mk ns' (.handler r cs) :: bs', by simp only [List.cons_append, stepBindings, hb]⟩

theorem step?_plug (he : Active e) (hc : ¬ Terminal c) (hnh : NotHandler c)
    (h : ∀ al, step? p (e.scope s) al c ≠ none) : ∀ al, step? p s al (e.plug c) ≠ none := by
  induction he generalizing s with
  | hole => exact h
  | letE he ih =>
    intro al
    simp only [Context.plug]
    rw [step?.eq_2]
    · simpa [Option.map_eq_none_iff] using ih h _
    · exact fun v hv => not_terminal_plug he hc (by rw [hv]; exact .ret)
  | app he ih =>
    intro al
    simp only [Context.plug]
    rw [step?.eq_6]
    · simpa [Option.map_eq_none_iff] using ih h _
    · exact fun _ _ _ _ hv => not_terminal_plug he hc (by rw [hv]; exact .fn)
  | bundleApp he ih =>
    intro al
    simp only [Context.plug]
    rw [step?.eq_9]
    · simpa [Option.map_eq_none_iff] using ih h _
    · exact fun _ hv => not_terminal_plug he hc (by rw [hv]; exact .bundle)
  | frame he ih =>
    intro al
    exact step?_frame (fun v hv => not_terminal_plug he hc (by rw [hv]; exact .ret)) (.inr (ih h))
  | binding hd he ih =>
    intro al
    simp only [Context.plug]
    rw [step?.eq_13]
    obtain ⟨bs', hb⟩ := stepBindings_plug (rest := _) (ns := _) hd (context_nonhandler he hnh) (ih h _)
    rw [hb]
    simp

theorem capRefs?_complete (h : CapValues caps refs) : capRefs? caps = some refs := by
  induction h with
  | nil => rfl
  | cons _ ih => simp [capRefs?, ih]

theorem lookup_ne_none : ∀ {fs : List (String × Comp)}, (tag, c) ∈ fs → fs.lookup tag ≠ none
  | [], h => by cases h
  | (t, d) :: fs, h => by
    simp only [List.lookup]
    split
    · simp
    · rename_i hne
      rcases List.mem_cons.mp h with he | h
      · cases he; simp at hne
      · exact lookup_ne_none h

theorem stepBindings_ready (h : Ready l bs cs) : stepBindings p s al bs = .done := by
  induction h with
  | nil => rfl
  | cons _ ih => simp [stepBindings, ih]

theorem ready?_ne_none (h : Ready l bs cs) (k : Nat) : ready? k bs ≠ none := by
  induction h with
  | nil => simp [ready?]
  | cons _ ih => simpa [ready?, Option.map_eq_none_iff] using ih

theorem head_step? (h : Head p s al r r') : ∀ al', step? p s al' r ≠ none := by
  intro al'
  cases h with
  | letReturn => simp [step?]
  | forceThunk => simp [step?]
  | beta h1 h2 => rw [step?.eq_5, ite_eq_left ⟨h1, h2⟩]; simp
  | global hd hr hc =>
    rw [step?.eq_7, ite_eq_left (Vals.normal_result (capValues_eval hc)), capRefs?_complete hc]
    dsimp only
    split
    · simp
    · rename_i hnone
      exact absurd (List.find?_eq_none.mp hnone _ hd) (by simp [References] at hr; simp [hr])
  | globalValues he hne =>
    rw [step?.eq_7, ite_eq_right (by simp [(Vals.changes_iff he).mp hne]), Vals.eval?_complete he]
    simp
  | bundleApp hm => rw [step?.eq_8]; exact lookup_ne_none hm
  | matchCase hv hbs hpre hpat hm =>
    subst hbs
    rw [step?.eq_10, ite_eq_left (Val.normal_result hv), firstMatch_complete hpre hm]
    simp [casePattern?_iff.mpr hpat]
  | dup => simp [step?]
  | drop => simp [step?]
  | forceValue he hne =>
    rw [step?.eq_4 _ _ _ _ (by rintro c rfl; cases he; exact hne rfl),
      ite_eq_right (by simp [(Val.changes_iff he).mp hne]), Val.eval?_complete he]
    simp
  | matchValue he hne =>
    rw [step?.eq_10, ite_eq_right (by simp [(Val.changes_iff he).mp hne]), Val.eval?_complete he]
    simp
  | destructure _ _ _ hr =>
    rw [step?.eq_13, stepBindings_ready hr]
    simp [Option.map_eq_none_iff, ready?_ne_none hr]
  | perform he hm hl =>
    exact step?_frame (fun v hv => by cases (plug_eq_nonlayer hv rfl).2) (.inl (frameEscape_perform he hm hl))
  | performValue he hne =>
    rw [step?.eq_14, ite_eq_right (by simp [(Val.changes_iff he).mp hne]), Val.eval?_complete he]
    simp
  | withReturn => simp [step?]
  | abort he =>
    exact step?_frame (fun v hv => by cases (plug_eq_nonlayer hv rfl).2) (.inl (frameEscape_abort he))

theorem step?_complete (h : Step p s al c c') : ∀ al', step? p s al' c ≠ none := by
  obtain ⟨e, r, r', a, he, rfl, -, hh⟩ := step_decompose h
  exact step?_plug he (head_not_terminal hh) (head_notHandler hh) (head_step? hh)

/-- `step?` decides whether a computation can step. -/
theorem step?_iff : (∃ c', Step p s al c c') ↔ step? p s al c ≠ none := by
  constructor
  · rintro ⟨c', h⟩; exact step?_complete h al
  · intro h
    cases hs : step? p s al c with
    | none => exact absurd hs h
    | some c' => exact ⟨c', step?_sound hs⟩

/-- On a well-typed term, `step?` returns the result of every `Step`, except that a `with`
block may be given a different fresh boundary label. -/
theorem step?_agrees (hp : p.WellTyped) (ht : CompTy p.signature s0 A Γ Δ es c r m) (hs : Step p s al c c') :
    ∃ c'', step? p s al c = some c'' ∧ (c'' = c' ∨ ∃ e bs b l1 l2 cs1 cs2, Active e ∧
      c = e.plug (.withE bs b) ∧ Ready l1 bs cs1 ∧ Ready l2 bs cs2 ∧
      c'' = e.plug (destructured l1 bs cs1 b) ∧ c' = e.plug (destructured l2 bs cs2 b)) := by
  cases hq : step? p s al c with
  | none => exact absurd hq (step?_complete hs al)
  | some c'' => exact ⟨c'', rfl, typed_step_deterministic hp ht (step?_sound hq) hs⟩

/-! A fuel-bounded interpreter for closed programs. -/

def run (p : Program) : Nat → Comp → Comp
  | 0, c => c
  | n + 1, c => match step? p [] [] c with
    | some c' => run p n c'
    | none => c

theorem run_steps : ∀ n c, Steps p c (run p n c)
  | 0, _ => .refl
  | n + 1, c => by
    simp only [run]
    split
    · rename_i c' h; exact .step (step?_sound h) (run_steps n c')
    · exact .refl

/-- When `run` stops before its fuel runs out on a well-typed closed program, it has
reached a terminal computation. -/
theorem run_terminal (hp : p.WellTyped) (ht : CompTy p.signature [] [] [] [] [] c (.ret t) m) (hok : RuntimeOK c)
    (hstop : step? p [] [] (run p n c) = none) : Terminal (run p n c) := by
  rcases type_safety hp ht hok (run_steps n c) with h | ⟨c'', hs⟩
  · exact h
  · exact absurd hstop (step?_complete hs [])

/- The interpreter runs inside the kernel: a `with` block with no handlers, then a match. -/
example : run ⟨[], []⟩ 10 (.letE (.ret (.tag "x"))
    (.withE [] (.matchE (.var 0) [(.tag "x", .ret (.tag "ok"))]))) = .ret (.tag "ok") := by rfl

end Lumo.Soundness.Unified
