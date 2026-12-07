import Lumo.Soundness.UnifiedTransport
import Lumo.Soundness.UnifiedTyping

/-! Substituting typed values and computations for variables preserves typing. A value
depends only on its locality, so it is typed with its locality as its scope and moves to
each use. A computation is typed in its variable's locality and extends to each use. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

structure SubOK (sig : Signature) (σv : Nat → Val) (σc : Nat → Comp)
    (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext)
    (Γ' : ValueContext) (Δ' : ComputationContext) : Prop where
  wf : AbortEnv.WF s A
  vals : ∀ (i : Nat) t m, Γ[i]? = some (t, m) → m <:+ s →
    (∃ j, σv i = .var j ∧ Γ'[j]? = some (t, m)) ∨
    (ValTy sig m (AbortEnv.restrict A m) Γ' Δ' (σv i) t m ∧ (σv i).FrameFree)
  comps : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ s →
    (∃ j, σc i = .var j ∧ Δ'[j]? = some (sc, q)) ∨
    (∃ mc, CompTy sig sc (AbortEnv.restrict A sc) Γ' Δ' q.effects (σc i) q mc ∧ mc <:+ sc ∧
      FrameFree (σc i))
  /- A variable holding plain data may be used outside its locality (spec :180), so its
  replacement is a variable or a value that is global itself. -/
  plain : ∀ (i : Nat) t m, Γ[i]? = some (t, m) → t.plain = true →
    (∃ j m', σv i = .var j ∧ Γ'[j]? = some (t, m')) ∨
    (ValTy sig [] [] Γ' Δ' (σv i) t [] ∧ (σv i).FrameFree)
  vstable : ∀ l i, Val.labelAbort l (σv i) = σv i
  cstable : ∀ l i, Comp.labelAbort l (σc i) = σc i

theorem AbortEnv.WF_nil : AbortEnv.WF s [] := fun _ _ _ h => by simp at h

theorem SubOK.append (h : SubOK sig σv σc s A Γ Δ Γ' Δ') (ts : ValueContext) :
    SubOK sig (upVal ts.length 0 σv) (upComp ts.length 0 σc) s A (ts ++ Γ) Δ (ts ++ Γ') Δ' where
  wf := h.wf
  vals := by
    intro i t m hi hm
    by_cases hn : i < ts.length
    · left
      refine ⟨i, by simp [upVal, hn], ?_⟩
      rw [List.getElem?_append_left hn] at hi
      rw [List.getElem?_append_left hn]; exact hi
    · rw [List.getElem?_append_right (by omega)] at hi
      have hv : upVal ts.length 0 σv i = (σv (i - ts.length)).rename (ts.length + ·) (0 + ·) := by
        simp [upVal, hn]
      rw [hv]
      rcases h.vals _ _ _ hi hm with ⟨j, hj, hΓ⟩ | ⟨ht, ff⟩
      · left
        refine ⟨ts.length + j, by rw [hj]; rfl, ?_⟩
        rw [List.getElem?_append_right (by omega)]; simpa using hΓ
      · right
        refine ⟨?_, (Val.frameFree_rename _ _ _).mpr ff⟩
        have := ValTy.ren ht ff (RenOK.reindex (Γ' := ts ++ Γ') (Δ' := Δ') (ρv := (ts.length + ·)) (ρc := (0 + ·)) (h.wf.restrict hm)
          (fun j t k hj _ => by rw [List.getElem?_append_right (by omega)]; simpa using hj)
          (fun j sc q hj _ => by simpa using hj)
          (fun j t k hj _ => ⟨k, by rw [List.getElem?_append_right (by omega)]; simpa using hj⟩))
        exact this
  comps := by
    intro i sc q hi hsc
    have hc : upComp ts.length 0 σc i = (σc i).rename (ts.length + ·) (0 + ·) := by
      simp [upComp]
    rw [hc]
    rcases h.comps _ _ _ hi hsc with ⟨j, hj, hΔ⟩ | ⟨mc, ht, hmc, ff⟩
    · left; exact ⟨j, by rw [hj]; simp [Comp.rename], hΔ⟩
    · right
      refine ⟨mc, ?_, hmc, (Comp.frameFree_rename _ _ _).mpr ff⟩
      exact CompTy.ren ht ff (RenOK.reindex (Γ' := ts ++ Γ') (Δ' := Δ') (ρv := (ts.length + ·)) (ρc := (0 + ·)) (h.wf.restrict hsc)
        (fun j t k hj _ => by rw [List.getElem?_append_right (by omega)]; simpa using hj)
        (fun j sc q hj _ => by simpa using hj)
        (fun j t k hj _ => ⟨k, by rw [List.getElem?_append_right (by omega)]; simpa using hj⟩))
  plain := by
    intro i t m hi hp
    by_cases hn : i < ts.length
    · left
      refine ⟨i, m, by simp [upVal, hn], ?_⟩
      rw [List.getElem?_append_left hn] at hi
      rw [List.getElem?_append_left hn]; exact hi
    · rw [List.getElem?_append_right (by omega)] at hi
      have hv : upVal ts.length 0 σv i = (σv (i - ts.length)).rename (ts.length + ·) (0 + ·) := by
        simp [upVal, hn]
      rw [hv]
      rcases h.plain _ _ _ hi hp with ⟨j, m', hj, hΓ⟩ | ⟨ht, ff⟩
      · left
        refine ⟨ts.length + j, m', by rw [hj]; rfl, ?_⟩
        rw [List.getElem?_append_right (by omega)]; simpa using hΓ
      · right
        refine ⟨?_, (Val.frameFree_rename _ _ _).mpr ff⟩
        exact ValTy.ren ht ff (RenOK.reindex (Γ' := ts ++ Γ') (Δ' := Δ') (ρv := (ts.length + ·))
          (ρc := (0 + ·)) AbortEnv.WF_nil
          (fun j t k hj _ => by rw [List.getElem?_append_right (by omega)]; simpa using hj)
          (fun j sc q hj _ => by simpa using hj)
          (fun j t k hj _ => ⟨k, by rw [List.getElem?_append_right (by omega)]; simpa using hj⟩))
  vstable := fun l => upVal_labelAbort _ _ _ l (h.vstable l)
  cstable := fun l => upComp_labelAbort _ _ _ l (h.cstable l)

/- A thunk, function, or handler body captures a suffix `m` of the scope. -/
theorem SubOK.restrict (h : SubOK sig σv σc s A Γ Δ Γ' Δ') (hm : m <:+ s) :
    SubOK sig σv σc m (AbortEnv.restrict A m) Γ Δ Γ' Δ' where
  wf := h.wf.restrict hm
  vals := by
    intro i t k hi hk
    rw [AbortEnv.restrict_restrict A hk]
    exact h.vals i t k hi (hk.trans hm)
  comps := by
    intro i sc q hi hsc
    rw [AbortEnv.restrict_restrict A hsc]
    exact h.comps i sc q hi (hsc.trans hm)
  plain := h.plain
  vstable := h.vstable
  cstable := h.cstable

/- Capabilities of a block in front of the scope; no variable lives among them. -/
theorem SubOK.front (h : SubOK sig σv σc s A Γ Δ Γ' Δ') (front : Scope)
    (hna : ∀ k, Resource.abort k ∉ front)
    (hΓ : ∀ (i : Nat) t k, Γ[i]? = some (t, k) → k <:+ front ++ s → k <:+ s)
    (hΔ : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ front ++ s → sc <:+ s) :
    SubOK sig σv σc (front ++ s) A Γ Δ Γ' Δ' where
  wf := h.wf.front hna
  vals := fun i t k hi hk => h.vals i t k hi (hΓ i t k hi hk)
  comps := fun i sc q hi hsc => h.comps i sc q hi (hΔ i sc q hi hsc)
  plain := h.plain
  vstable := h.vstable
  cstable := h.cstable

/- Capabilities of a block pushed under the top of the scope; no variable lives among them. -/
theorem SubOK.mid (h : SubOK sig σv σc (top ++ s) A Γ Δ Γ' Δ') (front : Scope)
    (hA : ∀ k t mb, A.lookup k = some (t, mb) → Resource.abort k ∈ top ++ s →
      mb <:+ s ∧ Resource.abort k ∉ mb)
    (hna : ∀ k, Resource.abort k ∉ front)
    (hΓ : ∀ (i : Nat) t k, Γ[i]? = some (t, k) → k <:+ top ++ (front ++ s) → k <:+ top ++ s)
    (hΔ : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ top ++ (front ++ s) → sc <:+ top ++ s) :
    SubOK sig σv σc (top ++ (front ++ s)) A Γ Δ Γ' Δ' where
  wf := fun k t mb hk hm => by
    have hm' : Resource.abort k ∈ top ++ s := by
      rcases List.mem_append.mp hm with hm | hm
      · exact List.mem_append_left _ hm
      · rcases List.mem_append.mp hm with hm | hm
        · exact absurd hm (hna k)
        · exact List.mem_append_right _ hm
    obtain ⟨h1, h2⟩ := hA k t mb hk hm'
    exact ⟨(h1.trans (List.suffix_append _ _)).trans (List.suffix_append _ _), h2⟩
  vals := fun i t k hi hk => h.vals i t k hi (hΓ i t k hi hk)
  comps := fun i sc q hi hsc => h.comps i sc q hi (hΔ i sc q hi hsc)
  plain := h.plain
  vstable := h.vstable
  cstable := h.cstable

/- A clause call: a fresh abort boundary on top of the scope. -/
theorem SubOK.clause (h : SubOK sig σv σc s A Γ Δ Γ' Δ') (l : Nat) (r : VTy)
    (hl : l ∉ Scope.labels s)
    (hΓ : ∀ (i : Nat) t k, Γ[i]? = some (t, k) → k <:+ .abort l :: s → k <:+ s)
    (hΔ : ∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ .abort l :: s → sc <:+ s) :
    SubOK sig σv σc (.abort l :: s) ((l, (r, s)) :: A) Γ Δ Γ' Δ' where
  wf := h.wf.push (front := []) hl (List.suffix_refl _) (fun _ h => by cases h)
  vals := by
    intro i t k hi hk
    have hk' := hΓ i t k hi hk
    rw [AbortEnv.restrict_cons_fresh A fun hm => hl (Scope.labels_of_mem
      (fun r hr _ => hk'.subset hr) _ hm)]
    exact h.vals i t k hi hk'
  comps := by
    intro i sc q hi hsc
    have hsc' := hΔ i sc q hi hsc
    rw [AbortEnv.restrict_cons_fresh A fun hm => hl (Scope.labels_of_mem
      (fun r hr _ => hsc'.subset hr) _ hm)]
    exact h.comps i sc q hi hsc'
  plain := h.plain
  vstable := h.vstable
  cstable := h.cstable

theorem lookup_shiftAbortEnv_restrict (hm : k <:+ m) (hl : Resource.abort l ∈ k)
    (hA : (AbortEnv.restrict A k).lookup l = some (t, mb)) :
    (AbortEnv.restrict (shiftAbortEnv (AbortEnv.restrict A m)) (Scope.shift k)).lookup l =
      some (t, Scope.shift mb) := by
  have hl' : Resource.abort l ∈ Scope.shift k :=
    (Scope.mem_shift_noncall (by intro j hj; cases hj)).mpr hl
  rw [AbortEnv.lookup_restrict hl', shiftAbortEnv_lookup, AbortEnv.lookup_restrict (hm.subset hl),
    ← AbortEnv.lookup_restrict hl, hA]
  rfl

/- Entering a call opened in a captured suffix `m` of the scope. -/
theorem SubOK.fn (h : SubOK sig σv σc s A Γ Δ Γ' Δ') (hm : m <:+ s) (vs : List VTy) (cs : List CTy) :
    SubOK sig (upVal vs.length cs.length σv) (upComp vs.length cs.length σc)
      (.call 0 :: Scope.shift m) (shiftAbortEnv (AbortEnv.restrict A m))
      (enterValues m vs Γ) (enterContext m cs Δ) (enterValues m vs Γ') (enterContext m cs Δ') where
  wf := (h.wf.restrict hm).shift
  vals := by
    intro i t k hi hk
    rcases enterValues_lookup hi with ⟨hn, rfl, hv⟩ | ⟨hn, k0, hg, rfl⟩
    · left
      exact ⟨i, by simp [upVal, hn], enterValues_param hv⟩
    · have hk0 := shift_suffix_call hk
      have hn' : ¬ i < vs.length := by omega
      have hv : upVal vs.length cs.length σv i =
          (σv (i - vs.length)).rename (vs.length + ·) (cs.length + ·) := by simp [upVal, hn']
      rw [hv]
      rcases h.vals _ _ _ hg (hk0.trans hm) with ⟨j, hj, hΓ⟩ | ⟨ht, ff⟩
      · left
        exact ⟨vs.length + j, by rw [hj]; rfl, enterValues_outer hΓ⟩
      · right
        refine ⟨?_, (Val.frameFree_rename _ _ _).mpr ff⟩
        exact ValTy.ren ht ff (RenOK.shiftIn ((h.wf.restrict (hk0.trans hm)))
          (fun l t mb hA hl => lookup_shiftAbortEnv_restrict hk0 hl hA)
          (fun j t n hj _ => enterValues_outer hj) (fun j sc q hj _ => enterContext_outer hj)
          (fun j t n hj _ => ⟨_, enterValues_outer hj⟩))
  comps := by
    intro i sc q hi hsc
    rcases enterContext_lookup hi with ⟨hn, rfl, hc⟩ | ⟨hn, sc0, hd, rfl⟩
    · left
      exact ⟨i, by simp [upComp, hn], enterContext_param hc⟩
    · have hsc0 := shift_suffix_call hsc
      have hn' : ¬ i < cs.length := by omega
      have hv : upComp vs.length cs.length σc i =
          (σc (i - cs.length)).rename (vs.length + ·) (cs.length + ·) := by simp [upComp, hn']
      rw [hv]
      rcases h.comps _ _ _ hd (hsc0.trans hm) with ⟨j, hj, hΔ⟩ | ⟨mc, ht, hmc, ff⟩
      · left
        exact ⟨cs.length + j, by rw [hj]; rfl, enterContext_outer hΔ⟩
      · right
        refine ⟨Scope.shift mc, ?_, Scope.shift_suffix hmc, (Comp.frameFree_rename _ _ _).mpr ff⟩
        exact CompTy.ren ht ff (RenOK.shiftIn ((h.wf.restrict (hsc0.trans hm)))
          (fun l t mb hA hl => lookup_shiftAbortEnv_restrict hsc0 hl hA)
          (fun j t n hj _ => enterValues_outer hj) (fun j sc q hj _ => enterContext_outer hj)
          (fun j t n hj _ => ⟨_, enterValues_outer hj⟩))
  plain := by
    intro i t k hi hp
    rcases enterValues_lookup hi with ⟨hn, rfl, hv⟩ | ⟨hn, k0, hg, rfl⟩
    · left
      exact ⟨i, _, by simp [upVal, hn], enterValues_param hv⟩
    · have hn' : ¬ i < vs.length := by omega
      have hv : upVal vs.length cs.length σv i =
          (σv (i - vs.length)).rename (vs.length + ·) (cs.length + ·) := by simp [upVal, hn']
      rw [hv]
      rcases h.plain _ _ _ hg hp with ⟨j, m', hj, hΓ⟩ | ⟨ht, ff⟩
      · left
        exact ⟨vs.length + j, _, by rw [hj]; rfl, enterValues_outer hΓ⟩
      · right
        refine ⟨?_, (Val.frameFree_rename _ _ _).mpr ff⟩
        have := ValTy.ren ht ff (RenOK.shiftIn (A' := []) AbortEnv.WF_nil
          (fun _ _ _ _ hl => by simp at hl)
          (fun j t n hj _ => enterValues_outer (s := m) (vs := vs) hj)
          (fun j sc q hj _ => enterContext_outer (s := m) (cs := cs) hj)
          (fun j t n hj _ => ⟨_, enterValues_outer hj⟩))
        simpa [Scope.shift] using this
  vstable := fun l => upVal_labelAbort _ _ _ l (h.vstable l)
  cstable := fun l => upComp_labelAbort _ _ _ l (h.cstable l)

theorem unrollValue_typed (h : ValTy sig s A Γ Δ u (.mu x t) m) (hw : VWF m [] (.mu x t))
    (hwu : VWF m [] (t.subst x (.mu x t))) :
    ValTy sig s A Γ Δ (unrollValue u) (t.subst x (.mu x t)) m := by
  cases u with
  | roll y b w => exact val_roll_inv h w x t y b rfl ⟨rfl, rfl⟩
  | _ => exact .unroll h hw hwu

theorem Fields.fst_subst (σv : Nat → Val) (σc : Nat → Comp) (fs : List (String × Comp)) :
    (Fields.subst σv σc fs).map Prod.fst = fs.map Prod.fst := by
  induction fs with
  | nil => rfl
  | cons f fs ih => obtain ⟨t, b⟩ := f; simp [Fields.subst, ih]

theorem Cases.mem_subst {σv : Nat → Val} {σc : Nat → Comp} {bs : List (Pat × Comp)}
    (h : (p, b) ∈ bs) :
    (p, b.subst (upVal p.arity 0 σv) (upComp p.arity 0 σc)) ∈ Cases.subst σv σc bs := by
  induction bs with
  | nil => cases h
  | cons pb bs ih =>
    obtain ⟨p0, b0⟩ := pb
    simp only [Cases.subst]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem Clauses.keys_subst (σv : Nat → Val) (σc : Nat → Comp) (cs : List Clause) :
    Clauses.keys (Clauses.subst σv σc cs) = Clauses.keys cs := by
  induction cs with
  | nil => rfl
  | cons c cs ih => obtain ⟨a, op, ts, b⟩ := c; simp_all [Clauses.subst, Clauses.keys, Clause.key]

theorem Clauses.mem_subst {σv : Nat → Val} {σc : Nat → Comp} {cs : List Clause}
    (h : Clause.mk a op ts b' ∈ Clauses.subst σv σc cs) :
    ∃ b, Clause.mk a op ts b ∈ cs ∧ b' = b.subst (upVal ts.length 0 σv) (upComp ts.length 0 σc) := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.subst] at h
    rcases List.mem_cons.mp h with he | h
    · simp only [Clause.mk.injEq] at he
      obtain ⟨rfl, rfl, rfl, rfl⟩ := he
      exact ⟨b0, List.mem_cons_self, rfl⟩
    · obtain ⟨b, hm, h1⟩ := ih h
      exact ⟨b, List.mem_cons_of_mem _ hm, h1⟩

theorem Clauses.mem_subst_of {σv : Nat → Val} {σc : Nat → Comp} {cs : List Clause}
    (h : Clause.mk a op ts b ∈ cs) :
    Clause.mk a op ts (b.subst (upVal ts.length 0 σv) (upComp ts.length 0 σc)) ∈ Clauses.subst σv σc cs := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.subst]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)


theorem Vals.frameFree_get {vs : List Val} (h : Vals.FrameFree vs) :
    ∀ (i : Nat) (v : Val), vs[i]? = some v → v.FrameFree := by
  induction vs with
  | nil => intro i v hv; simp at hv
  | cons w ws ih =>
    intro i v hv
    cases i with
    | zero => cases hv; exact h.1
    | succ i => exact ih h.2 i v hv

theorem Comps.frameFree_get {cs : List Comp} (h : Comps.FrameFree cs) :
    ∀ (i : Nat) (c : Comp), cs[i]? = some c → Unified.FrameFree c := by
  induction cs with
  | nil => intro i c hc; simp at hc
  | cons w ws ih =>
    intro i c hc
    cases i with
    | zero => cases hc; exact h.1
    | succ i => exact ih h.2 i c hc


theorem AbortEnv.keeps_of_restrict (hwf : AbortEnv.WF s A) (hsc : sc <:+ s) :
    AbortEnv.Keeps sc (AbortEnv.restrict A sc) A := fun l t mb hA hl =>
  let ⟨h1, h2⟩ := hwf.below hsc (AbortEnv.lookup_restrict_some hA).1 hl
  ⟨h1, h2, (AbortEnv.lookup_restrict_some hA).1⟩

theorem restrict_agree (A : AbortEnv) (hk : k <:+ m) :
    ∀ n, n <:+ k → AbortEnv.restrict (AbortEnv.restrict A m) n = AbortEnv.restrict A n :=
  fun _ hn => AbortEnv.restrict_restrict A (hn.trans hk)

mutual
theorem ValTy.subst : ValTy sig s A Γ Δ v t m → v.FrameFree → SubOK sig σv σc s A Γ Δ Γ' Δ' →
    ValTy sig s A Γ' Δ' (v.subst σv σc) t m
  | .var hi hm hw, _, h => by
    rcases h.vals _ _ _ hi hm with ⟨j, hj, hΓ⟩ | ⟨ht, _⟩
    · simp only [Val.subst, hj]; exact .var hΓ hm hw
    · exact ValTy.transport ht s A hm fun n hn => (AbortEnv.restrict_restrict A hn).symm
  | .tag, _, _ => .tag
  | .cap hc hm, _, _ => .cap hc hm
  | .tuple hv, ff, h => .tuple (ValsTy.subst hv ff h)
  | .thunk hm hw hb, ff, h => .thunk hm hw (CompTy.subst hb ff (h.restrict hm))
  | .roll hw hv, ff, h => .roll hw (ValTy.subst hv ff h)
  | .unroll hv hw hwu, ff, h => unrollValue_typed (ValTy.subst hv ff h) hw hwu
  | .sub hv hs hw hmm hm', ff, h => .sub (ValTy.subst hv ff h) hs hw hmm hm'
  | .plainVar hi hp hw, _, h => by
    rcases h.plain _ _ _ hi hp with ⟨j, m', hj, hΓ⟩ | ⟨ht, _⟩
    · simp only [Val.subst, hj]; exact .plainVar hΓ hp hw
    · exact ht.of_global
theorem ValsTy.subst : ValsTy sig s A Γ Δ vs ts m → Vals.FrameFree vs →
    SubOK sig σv σc s A Γ Δ Γ' Δ' → ValsTy sig s A Γ' Δ' (Vals.subst σv σc vs) ts m
  | .nil, _, _ => .nil
  | .cons hv hs hm, ff, h => .cons (ValTy.subst hv ff.1 h) (ValsTy.subst hs ff.2 h) hm
theorem CompTy.subst : CompTy sig s A Γ Δ es c r m → FrameFree c → SubOK sig σv σc s A Γ Δ Γ' Δ' →
    CompTy sig s A Γ' Δ' es (c.subst σv σc) r m
  | .var hi hsc he hw, _, h => by
    rcases h.comps _ _ _ hi hsc with ⟨j, hj, hΔ⟩ | ⟨mc, ht, hmc, ff⟩
    · simp only [Comp.subst, hj]; exact .var hΔ hsc he hw
    · exact .effects (.sub (CompTy.extend ht ff hsc (AbortEnv.keeps_of_restrict h.wf hsc)) .refl hw
        hmc hsc) he
  | .ret hv, ff, h => .ret (ValTy.subst hv ff h)
  | .letE hc hb, ff, h => .letE (CompTy.subst hc ff.1 h) (CompTy.subst hb ff.2 (h.append [_]))
  | .force hv, ff, h => .force (ValTy.subst hv ff h)
  | .fn hms hw hb hm', ff, h => .fn hms hw (CompTy.subst hb ff (h.fn hms _ _)) hm'
  | .app hf he hv hc, ff, h =>
    .app (CompTy.subst hf ff.1 h) he (ValsTy.subst hv ff.2.1 h) (CompsTy.subst hc ff.2.2 h)
  | .global hf hr hv hi hw, ff, h => .global hf hr (ValsTy.subst hv ff h) hi hw
  | .bundle hf hn, ff, h => .bundle (FieldsTy.subst hf ff h) (by rw [Fields.fst_subst]; exact hn)
  | .bundleApp hc hm, ff, h => .bundleApp (CompTy.subst hc ff h) hm
  | .matchE hv he hc hw, ff, h => by
    refine .matchE (ValTy.subst hv ff.1 h) ?_ (CasesTy.subst hc ff.2 h) hw
    intro w hw
    obtain ⟨p, b, caps, hm, hmatch⟩ := he w hw
    exact ⟨p, _, caps, Cases.mem_subst hm, hmatch⟩
  | .dup hv hb, ff, h => .dup (ValTy.subst hv ff.1 h) (CompTy.subst hb ff.2 (h.append [_]))
  | .drop hv, ff, h => .drop (ValTy.subst hv ff h)
  | .handler hms hw hn hc, ff, h => .handler hms hw hn (ClausesTy.subst hc ff (h.restrict hms))
  | @CompTy.withE _ m r k s A Γ Δ es L hw hn hms hb, ff, h => by
    simp only [Comp.subst]
    refine .withE (L ++ ctxLabels Γ Δ) hw (by rw [Block.names_subst]; exact hn) hms ?_
    intro l hL hl
    have hL1 : l ∉ L := fun hm => hL (List.mem_append_left _ hm)
    have hL2 : l ∉ ctxLabels Γ Δ := fun hm => hL (List.mem_append_right _ hm)
    exact BlockTy.subst (hb l hL1 hl) ff (fun _ h => by cases h) h.wf
      (fun i t n hi => .inr fun hn => hL2 (List.mem_append_left _
        (List.mem_flatMap.mpr ⟨(t, n), List.mem_of_getElem? hi, hn⟩)))
      (fun i sc q hi => .inr fun hn => hL2 (List.mem_append_right _
        (List.mem_flatMap.mpr ⟨(sc, q), List.mem_of_getElem? hi, hn⟩))) h
  | .abortAt ha hm hv hmv, ff, h => .abortAt ha hm (ValTy.subst hv ff h) hmv
  | .perform hv ho hvs hw, ff, h => .perform (ValTy.subst hv ff.1 h) ho (ValsTy.subst hvs ff.2 h) hw
  | .frame _ _ _ _ _ _, ff, _ => ff.elim
  | .sub hc hs hw hmm hm', ff, h => .sub (CompTy.subst hc ff h) hs hw hmm hm'
  | .effects hc he, ff, h => .effects (CompTy.subst hc ff h) he
  | .plain hc hp, ff, h => .plain (CompTy.subst hc ff h) hp
  | .performBot hv hvs, ff, h => .performBot (ValTy.subst hv ff.1 h) (ValsTy.subst hvs ff.2 h)
  | .globalBot hf hv hl ht hb, ff, h => .globalBot hf (ValsTy.subst hv ff h) hl ht hb
  | .botGlobal hc, ff, h => .botGlobal (CompTy.subst hc ff h)
theorem CompsTy.subst : CompsTy sig s A Γ Δ cs rs m → Comps.FrameFree cs →
    SubOK sig σv σc s A Γ Δ Γ' Δ' → CompsTy sig s A Γ' Δ' (Comps.subst σv σc cs) rs m
  | .nil, _, _ => .nil
  | .cons hc hs hm, ff, h => .cons (CompTy.subst hc ff.1 h) (CompsTy.subst hs ff.2 h) hm
theorem FieldsTy.subst : FieldsTy sig s A Γ Δ es fs ts m → Fields.FrameFree fs →
    SubOK sig σv σc s A Γ Δ Γ' Δ' → FieldsTy sig s A Γ' Δ' es (Fields.subst σv σc fs) ts m
  | .nil, _, _ => .nil
  | .cons hc hs hm, ff, h => .cons (CompTy.subst hc ff.1 h) (FieldsTy.subst hs ff.2 h) hm
theorem CasesTy.subst : CasesTy sig s A Γ Δ es t mv bs r m → Cases.FrameFree bs →
    SubOK sig σv σc s A Γ Δ Γ' Δ' → CasesTy sig s A Γ' Δ' es t mv (Cases.subst σv σc bs) r m
  | .nil, _, _ => .nil
  | @CasesTy.cons _ pat _ _ t mv _ _ _ b _ _ _ _ hp hb hs hm, ff, h => by
    have := CompTy.subst hb ff.1 (h.append ((patternBindings pat t).map (·, mv)))
    rw [List.length_map, patternBindings_length] at this
    exact .cons hp this (CasesTy.subst hs ff.2 h) hm
theorem ClausesTy.subst : ClausesTy sig s A Γ Δ es r cs caps → Clauses.FrameFree cs →
    SubOK sig σv σc s A Γ Δ Γ' Δ' →
    ClausesTy sig s A Γ' Δ' es r (Clauses.subst σv σc cs) caps
  | .mk L loc declared sound complete hloc bodies keys, ff, h => by
    refine .mk (L ++ ctxLabels Γ Δ) loc declared ?_ ?_ hloc ?_ (by rw [Clauses.keys_subst]; exact keys)
    · intro cap op ts b hm
      obtain ⟨b0, hm0, rfl⟩ := Clauses.mem_subst hm
      exact sound _ _ _ _ hm0
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      exact ⟨_, Clauses.mem_subst_of hb⟩
    · intro cap op o b hc ho hm l hL hl
      obtain ⟨b0, hm0, rfl⟩ := Clauses.mem_subst hm
      have hL1 : l ∉ L := fun hm => hL (List.mem_append_left _ hm)
      have hL2 : l ∉ ctxLabels Γ Δ := fun hm => hL (List.mem_append_right _ hm)
      have hf : ∀ x ∈ [Resource.abort l], l ∈ Resource.labels x := by
        intro x hx; simp at hx; subst hx; simp [Resource.labels]
      have := CompTy.subst (bodies cap op o b0 hc ho hm0 l hL1 hl)
        ((Comp.frameFree_labelAbort b0 l).mpr (Clauses.frameFree_mem ff hm0))
        ((h.clause l r hl (ctx_front_vals (front := [.abort l]) hf hL2)
          (ctx_front_comps (front := [.abort l]) hf hL2)).append
          (o.params.map (·, .abort l :: s)))
      rw [List.length_map] at this
      rwa [← Comp.labelAbort_subst b0 l _ _ (upVal_labelAbort _ _ _ l (h.vstable l))
        (upComp_labelAbort _ _ _ l (h.cstable l))] at this
/- The top of a block's scope holds only its own boundary, so no outer variable lives
there. -/
theorem BlockTy.subst : BlockTy sig top s A Γ Δ es l r m k → Block.FrameFree k →
    (∀ x ∈ top, l ∈ Resource.labels x) →
    (∀ k t mb, A.lookup k = some (t, mb) → Resource.abort k ∈ top ++ s → mb <:+ s ∧ Resource.abort k ∉ mb) →
    (∀ (i : Nat) t n, Γ[i]? = some (t, n) → n <:+ s ∨ l ∉ Scope.labels n) →
    (∀ (i : Nat) sc q, Δ[i]? = some (sc, q) → sc <:+ s ∨ l ∉ Scope.labels sc) →
    SubOK sig σv σc (top ++ s) A Γ Δ Γ' Δ' →
    BlockTy sig top s A Γ' Δ' es l r m (k.subst σv σc)
  | .body hb, ff, _, _, _, _, h => .body (CompTy.subst hb ff h)
  | @BlockTy.bind _ top s A Γ Δ es h0 r mh m l ns k hh hmh hfit hb, ff, htop, hA, hΓ, hΔ, h => by
    have hf : ∀ x ∈ top ++ capScope l ns, l ∈ Resource.labels x := by
      intro x hx
      rcases List.mem_append.mp hx with hx | hx
      · exact htop x hx
      · exact capScope_labels l ns x hx
    have hback : ∀ n, (n <:+ s ∨ l ∉ Scope.labels n) → n <:+ top ++ (capScope l ns ++ s) → n <:+ top ++ s :=
      fun n hn hm => hn.elim (fun h => h.trans (List.suffix_append _ _)) fun hl =>
        (front_fresh hf (by rwa [List.append_assoc]) hl).trans (List.suffix_append _ _)
    have hsub := (h.mid (capScope l ns) hA (fun k => capScope_no_abort l k _)
      (fun i t n hi hn => hback n (hΓ i t n hi) hn)
      (fun i sc q hi hn => hback sc (hΔ i sc q hi) hn)).append
      ((capTypes l ns).map (·, capScope l ns ++ s))
    have hrest := BlockTy.subst hb ff.2 htop (by
      intro k t mb hk hm
      have hm' : Resource.abort k ∈ top ++ s := by
        rcases List.mem_append.mp hm with hm | hm
        · exact List.mem_append_left _ hm
        · rcases List.mem_append.mp hm with hm | hm
          · exact absurd hm (capScope_no_abort l k ns)
          · exact List.mem_append_right _ hm
      obtain ⟨h1, h2⟩ := hA k t mb hk hm'
      exact ⟨h1.trans (List.suffix_append _ _), h2⟩) (by
      intro i t n hi
      rw [List.getElem?_append] at hi
      split at hi
      · rw [List.getElem?_map] at hi
        cases hx : (capTypes l ns)[i]? with
        | none => simp [hx] at hi
        | some x => simp only [hx, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
                    exact .inl (hi.2 ▸ List.suffix_refl _)
      · exact (hΓ _ t n hi).imp (fun h => h.trans (List.suffix_append _ _)) id)
      (fun i sc q hi => (hΔ i sc q hi).imp (fun h => h.trans (List.suffix_append _ _)) id) hsub
    rw [List.length_map, capTypes_length] at hrest
    simp only [Block.subst]
    exact .bind (CompTy.subst hh ff.1 h) hmh hfit hrest
end

theorem ValsTy.get (h : ValsTy sig s A Γ Δ vs ts m) :
    ∀ (i : Nat) (t : VTy), ts[i]? = some t →
      ∃ v m', vs[i]? = some v ∧ ValTy sig s A Γ Δ v t m' ∧ m' <:+ m := by
  induction vs generalizing ts m with
  | nil => cases h; intro i t ht; simp at ht
  | cons w ws ih =>
    cases h with
    | cons hv hs hm =>
      intro i t ht
      cases i with
      | zero => cases ht; exact ⟨_, _, rfl, hv, List.suffix_refl _⟩
      | succ i =>
        obtain ⟨v, m', h1, h2, h3⟩ := ih hs i t ht
        exact ⟨v, m', h1, h2, h3.trans hm⟩

theorem CompsTy.get (h : CompsTy sig s A Γ Δ cs rs m) :
    ∀ (i : Nat) (r : CTy), rs[i]? = some r →
      ∃ c m', cs[i]? = some c ∧ CompTy sig s A Γ Δ r.effects c r m' ∧ m' <:+ m := by
  induction cs generalizing rs m with
  | nil => cases h; intro i r hr; simp at hr
  | cons w ws ih =>
    cases h with
    | cons hc hs hm =>
      intro i r hr
      cases i with
      | zero => cases hr; exact ⟨_, _, rfl, hc, List.suffix_refl _⟩
      | succ i =>
        obtain ⟨c, m', h1, h2, h3⟩ := ih hs i r hr
        exact ⟨c, m', h1, h2, h3.trans hm⟩

theorem ValsTy.stable_get (h : ValsTy sig s A Γ Δ vs ts m) (l : Nat) :
    ∀ i, Val.labelAbort l (valueArgs vs i) = valueArgs vs i := by
  intro i
  unfold valueArgs
  cases hv : vs[i]? with
  | none => rfl
  | some v =>
    obtain ⟨t, ht⟩ : ∃ t, ts[i]? = some t := by
      have hl := vals_length h
      have hi : i < vs.length := (List.getElem?_eq_some_iff.mp hv).1
      exact ⟨ts[i], List.getElem?_eq_getElem (by omega)⟩
    obtain ⟨v', _, hv', hty, _⟩ := h.get i t ht
    rw [hv] at hv'; cases hv'
    exact ValTy.stable l hty

theorem CompsTy.stable_get (h : CompsTy sig s A Γ Δ cs rs m) (l : Nat) :
    ∀ i, Comp.labelAbort l (compArgs cs i) = compArgs cs i := by
  intro i
  unfold compArgs
  cases hc : cs[i]? with
  | none => rfl
  | some c =>
    obtain ⟨r, hr⟩ : ∃ r, rs[i]? = some r := by
      have hl := comps_length h
      have hi : i < cs.length := (List.getElem?_eq_some_iff.mp hc).1
      exact ⟨rs[i], List.getElem?_eq_getElem (by omega)⟩
    obtain ⟨c', _, hc', hty, _⟩ := h.get i r hr
    rw [hc] at hc'; cases hc'
    exact CompTy.stable l hty

theorem AbortEnv.keeps_restrict (h : AbortEnv.WF s A) :
    AbortEnv.Keeps s A (AbortEnv.restrict A s) := fun l t mb hA hl =>
  let ⟨h1, h2⟩ := h l t mb hA hl
  ⟨h1, h2, by rw [AbortEnv.lookup_restrict hl]; exact hA⟩

/- Arguments for value parameters that live at locality `k`, which holds the arguments, and
computation parameters that live in the scope `s` itself, the innermost locality. -/
theorem SubOK.args (hwf : AbortEnv.WF s A) (hk : k <:+ s) (hv : ValsTy sig s A Γ Δ vs ts mv)
    (hmv : mv <:+ k) (ffv : Vals.FrameFree vs) (hc : CompsTy sig s A Γ Δ cs rs mc)
    (ffc : Comps.FrameFree cs) :
    SubOK sig (valueArgs vs) (compArgs cs) s A (ts.map (·, k) ++ Γ) (rs.map (s, ·) ++ Δ) Γ Δ where
  wf := hwf
  vals := by
    intro i t k hi hk
    have hl := vals_length hv
    by_cases hn : i < ts.length
    · right
      rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map] at hi
      cases hti : ts[i]? with
      | none => simp [hti] at hi
      | some t0 =>
        simp only [hti, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
        obtain ⟨rfl, rfl⟩ := hi
        obtain ⟨v, m', hvi, ht, hm'⟩ := hv.get i _ hti
        have : valueArgs vs i = v := by simp [valueArgs, hvi]
        rw [this]
        have hmk := hm'.trans hmv
        have ht' := ValTy.sub ht .refl (VWF.suffix hmk (ValTy.regular ht)) hmk hk
        exact ⟨ValTy.transport ht' _ _ (List.suffix_refl _) fun n hn =>
            AbortEnv.restrict_restrict A hn, Vals.frameFree_get ffv i v hvi⟩
    · left
      rw [List.getElem?_append_right (by simp; omega), List.length_map] at hi
      refine ⟨i - vs.length, ?_, by rw [hl]; exact hi⟩
      simp [valueArgs, List.getElem?_eq_none (show vs.length ≤ i by omega)]
  comps := by
    intro i sc q hi hsc
    have hl := comps_length hc
    by_cases hn : i < rs.length
    · right
      rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map] at hi
      cases hri : rs[i]? with
      | none => simp [hri] at hi
      | some r0 =>
        simp only [hri, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
        obtain ⟨rfl, rfl⟩ := hi
        obtain ⟨c, m', hci, ht, _⟩ := hc.get i _ hri
        have : compArgs cs i = c := by simp [compArgs, hci]
        rw [this]
        have ffc' := Comps.frameFree_get ffc i c hci
        exact ⟨m', CompTy.extend ht ffc' (List.suffix_refl _) (AbortEnv.keeps_restrict hwf),
          CompTy.locality ht, ffc'⟩
    · left
      rw [List.getElem?_append_right (by simp; omega), List.length_map] at hi
      refine ⟨i - cs.length, ?_, by rw [hl]; exact hi⟩
      simp [compArgs, List.getElem?_eq_none (show cs.length ≤ i by omega)]
  plain := by
    intro i t k hi hp
    have hl := vals_length hv
    by_cases hn : i < ts.length
    · right
      rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map] at hi
      cases hti : ts[i]? with
      | none => simp [hti] at hi
      | some t0 =>
        simp only [hti, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
        obtain ⟨rfl, rfl⟩ := hi
        obtain ⟨v, m', hvi, ht, _⟩ := hv.get i _ hti
        have : valueArgs vs i = v := by simp [valueArgs, hvi]
        rw [this]
        exact ⟨ht.global hp, Vals.frameFree_get ffv i v hvi⟩
    · left
      rw [List.getElem?_append_right (by simp; omega), List.length_map] at hi
      refine ⟨i - vs.length, k, ?_, by rw [hl]; exact hi⟩
      simp [valueArgs, List.getElem?_eq_none (show vs.length ≤ i by omega)]
  vstable := fun l => ValsTy.stable_get hv l
  cstable := fun l => CompsTy.stable_get hc l

theorem CompTy.instantiate (hwf : AbortEnv.WF s A) (hk : k <:+ s)
    (hb : CompTy sig s A (ts.map (·, k) ++ Γ) (rs.map (s, ·) ++ Δ) es b r m)
    (ffb : FrameFree b) (hv : ValsTy sig s A Γ Δ vs ts mv) (hmv : mv <:+ k) (ffv : Vals.FrameFree vs)
    (hc : CompsTy sig s A Γ Δ cs rs mc) (ffc : Comps.FrameFree cs) :
    CompTy sig s A Γ Δ es (Unified.instantiate b vs cs) r m :=
  CompTy.subst hb ffb (SubOK.args hwf hk hv hmv ffv hc ffc)

theorem CompTy.instantiate_vals (hwf : AbortEnv.WF s A) (hk : k <:+ s)
    (hb : CompTy sig s A (ts.map (·, k) ++ Γ) Δ es b r m) (ffb : FrameFree b)
    (hv : ValsTy sig s A Γ Δ vs ts mv) (hmv : mv <:+ k) (ffv : Vals.FrameFree vs) :
    CompTy sig s A Γ Δ es (Unified.instantiate b vs []) r m :=
  CompTy.instantiate (rs := []) hwf hk (by simpa using hb) ffb hv hmv ffv .nil trivial

end Lumo.Soundness.Unified
