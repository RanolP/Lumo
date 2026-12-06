import Lumo.Soundness.UnifiedTypes
import Lumo.Soundness.UnifiedSyntaxSubst

/-! Renaming variables and substituting scopes preserve typing of frame-free terms. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- Top-level function types mention no call resource. -/
def SigClosed (sig : Signature) : Prop :=
  ∀ f ∈ sig.functions, ∀ refs (σ : Nat → Scope), (f.type refs).scopeSubst σ = f.type refs

theorem operation_closed (hsig : sig.WellFormed) (ho : OperationAt sig cap op o) :
    VWFs [] [] o.params ∧ VWF [] [] o.result := by
  obtain ⟨d, hd, _, hm, _⟩ := ho
  exact (hsig.2.2 d hd).2.1 o hm

theorem callFree_nil : CallFree [] := fun _ h => List.not_mem_nil h

theorem operation_params_fixed (hsig : sig.WellFormed) (ho : OperationAt sig cap op o)
    (σ : Nat → Scope) : VTys.scopeSubst σ o.params = o.params :=
  VWFs.scopeSubst_fixed σ callFree_nil (operation_closed hsig ho).1

theorem operation_result_fixed (hsig : sig.WellFormed) (ho : OperationAt sig cap op o)
    (σ : Nat → Scope) : o.result.scopeSubst σ = o.result :=
  VWF.scopeSubst_fixed σ callFree_nil (operation_closed hsig ho).2

theorem Scope.call_subst {σ : Nat → Scope} {s : Scope} (h : Resource.call d ∈ s) :
    Included (σ d) (Scope.subst σ s) := by
  intro x hx
  exact List.mem_flatMap.mpr ⟨_, h, by simpa using hx⟩

theorem capEffects_subst (σ : Nat → Scope) (s : Scope) :
    Included (s.filterMap (fun r => match r with | .capability c => some c | _ => none))
      ((Scope.subst σ s).filterMap (fun r => match r with | .capability c => some c | _ => none)) := by
  intro c hc
  obtain ⟨r, hr, he⟩ := List.mem_filterMap.mp hc
  refine List.mem_filterMap.mpr ⟨r, Scope.mem_subst hr ?_, he⟩
  intro k hk; subst hk; simp at he

theorem capScope_subst (σ : Nat → Scope) (l : Nat) (ns : List (String × String)) (s : Scope) :
    Scope.subst σ (capScope l ns ++ s) = capScope l ns ++ Scope.subst σ s := by
  rw [Scope.subst_append]
  congr 1
  apply Scope.subst_callFree
  intro k hk
  simp [capScope, capRefs, Effects.capRefs] at hk

theorem capTypes_scopeSubst (σ : Nat → Scope) (l : Nat) (ns : List (String × String)) :
    (capTypes l ns).map (VTy.scopeSubst σ) = capTypes l ns := by
  simp [capTypes, VTy.scopeSubst]

theorem refs_cap_scopeSubst (σ : Nat → Scope) (refs : EffectSet) :
    VTys.scopeSubst σ (refs.map VTy.cap) = refs.map VTy.cap := by
  rw [VTys.scopeSubst_eq_map]; simp [VTy.scopeSubst]

theorem refScope_subst (σ : Nat → Scope) (refs : EffectSet) :
    Scope.subst σ (refScope refs) = refScope refs := by
  apply Scope.subst_callFree
  intro k hk
  simp [refScope] at hk

theorem upRen_zero (ρ : Nat → Nat) : upRen 0 ρ = ρ := by
  funext i; simp [upRen, Core.upRen]

theorem lookup_append_upRen {α β : Type} {Γ : List α} {Γ' : List β} {ρ : Nat → Nat} {f : α → β}
    (h : ∀ i t, Γ[i]? = some t → Γ'[ρ i]? = some (f t)) (ts : List α) :
    ∀ i t, (ts ++ Γ)[i]? = some t → (ts.map f ++ Γ')[upRen ts.length ρ i]? = some (f t) := by
  intro i t hi
  by_cases hn : i < ts.length
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_left hn] at hi
    rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map, hi]; rfl
  · simp only [upRen, Core.upRen, hn, ↓reduceIte]
    rw [List.getElem?_append_right (by omega)] at hi
    rw [List.getElem?_append_right (by simp), List.length_map]
    simpa using h _ _ hi

theorem lookup_map {α β : Type} {xs : List α} {f : α → β} {i : Nat} {y : β}
    (h : (xs.map f)[i]? = some y) : ∃ x, xs[i]? = some x ∧ y = f x := by
  rw [List.getElem?_map] at h
  cases hx : xs[i]? with
  | none => simp [hx] at h
  | some x => simp [hx] at h; exact ⟨x, rfl, h.symm⟩

theorem enterContext_lookup {pc : Scope} {cs : List CTy} {Δ : ComputationContext} {i : Nat}
    {sc : Scope} {q : CTy} (h : (enterContext pc cs Δ)[i]? = some (sc, q)) :
    (i < cs.length ∧ sc = .call 0 :: Scope.shift pc ∧ ∃ c, cs[i]? = some c ∧ q = c.shift) ∨
    (cs.length ≤ i ∧ ∃ sc0 q0, Δ[i - cs.length]? = some (sc0, q0) ∧ sc = Scope.shift sc0 ∧ q = q0.shift) := by
  unfold enterContext at h
  by_cases hn : i < cs.length
  · rw [List.getElem?_append_left (by simpa using hn)] at h
    obtain ⟨c, hc, he⟩ := lookup_map h
    simp only [Prod.mk.injEq] at he
    exact .inl ⟨hn, he.1, c, hc, he.2⟩
  · rw [List.getElem?_append_right (by simp; omega), List.length_map] at h
    obtain ⟨⟨sc0, q0⟩, hc, he⟩ := lookup_map h
    simp only [Prod.mk.injEq] at he
    exact .inr ⟨by omega, sc0, q0, hc, he.1, he.2⟩

theorem enterContext_param {pc : Scope} {cs : List CTy} {Δ : ComputationContext} {i : Nat} {c : CTy}
    (h : cs[i]? = some c) : (enterContext pc cs Δ)[i]? = some (.call 0 :: Scope.shift pc, c.shift) := by
  have hn : i < cs.length := (List.getElem?_eq_some_iff.mp h).1
  unfold enterContext
  rw [List.getElem?_append_left (by simpa using hn), List.getElem?_map, h]; rfl

theorem enterContext_outer {pc : Scope} {cs : List CTy} {Δ : ComputationContext} {j : Nat}
    {sc : Scope} {q : CTy} (h : Δ[j]? = some (sc, q)) :
    (enterContext pc cs Δ)[cs.length + j]? = some (Scope.shift sc, q.shift) := by
  unfold enterContext
  rw [List.getElem?_append_right (by simp), List.length_map, Nat.add_sub_cancel_left,
    List.getElem?_map, h]; rfl

mutual
theorem patternBindings_length : ∀ (p : Pat) (t : VTy), (patternBindings p t).length = p.arity
  | .tag _, _ => by simp [patternBindings, Core.Pat.arity]
  | .capture, _ => by simp [patternBindings, Core.Pat.arity]
  | .tuple ps, t => by
    simp only [patternBindings, Core.Pat.arity]; exact patternFields_length ps t 0
theorem patternFields_length : ∀ (ps : List Pat) (t : VTy) (i : Nat),
    (patternFields ps t i).length = (ps.map Core.Pat.arity).sum
  | [], _, _ => rfl
  | p :: ps, t, i => by
    simp only [patternFields, List.length_append, patternBindings_length,
      patternFields_length ps t (i + 1), List.map_cons, List.sum_cons]
end

structure RenOK (σs : Nat → Scope) (ρv ρc : Nat → Nat) (s : Scope) (A : AbortEnv)
    (Γ : List VTy) (Δ : ComputationContext) (s' : Scope) (A' : AbortEnv)
    (Γ' : List VTy) (Δ' : ComputationContext) : Prop where
  scope : Included (Scope.subst σs s) s'
  abort : ∀ l t, A.lookup l = some t → Resource.abort l ∈ s → A'.lookup l = some (t.scopeSubst σs)
  vals : ∀ i t, Γ[i]? = some t → Γ'[ρv i]? = some (t.scopeSubst σs)
  comps : ∀ i sc q, Δ[i]? = some (sc, q) →
    ∃ sc', Δ'[ρc i]? = some (sc', q.scopeSubst σs) ∧ Included sc' (Scope.subst σs sc)

theorem AbortEnv.lookup_map (A : AbortEnv) (f : VTy → VTy) (l : Nat) :
    (A.map fun e => (e.1, f e.2)).lookup l = (A.lookup l).map f := by
  induction A with
  | nil => rfl
  | cons e A ih =>
    obtain ⟨k, u⟩ := e
    by_cases hk : l = k
    · subst hk; simp only [List.map_cons, AbortEnv.lookup_cons_self, Option.map_some]
    · simp only [List.map_cons]
      rw [AbortEnv.lookup_cons_ne _ _ hk, AbortEnv.lookup_cons_ne _ _ hk, ih]

theorem shiftAbortEnv_lookup (A : AbortEnv) (l : Nat) :
    (shiftAbortEnv A).lookup l = (A.lookup l).map VTy.shift := AbortEnv.lookup_map A _ l

theorem abort_mem_shift {s : Scope} (h : Resource.abort l ∈ (Resource.call 0 :: Scope.shift s)) :
    Resource.abort l ∈ s := by
  rcases List.mem_cons.mp h with h | h
  · cases h
  · obtain ⟨r, hr, he⟩ := List.mem_map.mp h
    cases r <;> simp [Resource.shift] at he
    subst he; exact hr

theorem RenOK.append (h : RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ') (ts : List VTy) :
    RenOK σs (upRen ts.length ρv) (upRen 0 ρc) s A (ts ++ Γ) Δ s' A'
      (ts.map (VTy.scopeSubst σs) ++ Γ') Δ' where
  scope := h.scope
  abort := h.abort
  vals := lookup_append_upRen h.vals ts
  comps := by rw [upRen_zero]; exact h.comps

theorem RenOK.scope_front (h : RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ') (front : Scope)
    (hf : Scope.subst σs front = front) : Included (Scope.subst σs (front ++ s)) (front ++ s') := by
  rw [Scope.subst_append, hf]
  intro x hx
  rcases List.mem_append.mp hx with hx | hx
  · exact List.mem_append_left _ hx
  · exact List.mem_append_right _ (h.scope _ hx)

theorem capScope_no_abort (l k : Nat) (ns : List (String × String)) :
    Resource.abort k ∉ capScope l ns := by
  simp [capScope, capRefs, Effects.capRefs]

theorem RenOK.withScope (h : RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ') (front : Scope)
    (hf : Scope.subst σs front = front) (ha : ∀ k, Resource.abort k ∉ front) :
    RenOK σs ρv ρc (front ++ s) A Γ Δ (front ++ s') A' Γ' Δ' where
  scope := h.scope_front front hf
  abort := by
    intro k t hm hs
    rcases List.mem_append.mp hs with hs | hs
    · exact absurd hs (ha k)
    · exact h.abort k t hm hs
  vals := h.vals
  comps := h.comps

theorem RenOK.clause (h : RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ') (l : Nat) (r : VTy) :
    RenOK σs ρv ρc (.abort l :: s) ((l, r) :: A) Γ Δ (.abort l :: s')
      ((l, r.scopeSubst σs) :: A') Γ' Δ' where
  scope := h.scope_front [.abort l] (Scope.subst_abort σs l)
  abort := by
    intro k t hm hs
    by_cases hk : k = l
    · subst hk
      rw [AbortEnv.lookup_cons_self] at hm ⊢
      cases hm; rfl
    · rw [AbortEnv.lookup_cons_ne _ _ hk] at hm ⊢
      rcases List.mem_cons.mp hs with he | hs
      · cases he; exact absurd rfl hk
      · exact h.abort k t hm hs
  vals := h.vals
  comps := h.comps

theorem RenOK.thunk (h : RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ') (captures : Scope)
    (hi : Included captures s) :
    RenOK σs ρv ρc captures (AbortEnv.restrict A captures) Γ Δ (Scope.subst σs captures)
      (AbortEnv.restrict A' (Scope.subst σs captures)) Γ' Δ' where
  scope := fun _ h => h
  abort := by
    intro l t hm _
    obtain ⟨hA, hc⟩ := AbortEnv.lookup_restrict_some hm
    have hc' : Resource.abort l ∈ Scope.subst σs captures := Scope.mem_subst hc (by intro k hk; cases hk)
    rw [AbortEnv.lookup_restrict hc']
    exact h.abort l t hA (hi _ hc)
  vals := h.vals
  comps := h.comps

theorem Scope.shift_mono {s t : Scope} (h : Included s t) : Included (Scope.shift s) (Scope.shift t) := by
  intro x hx
  obtain ⟨r, hr, rfl⟩ := List.mem_map.mp hx
  exact List.mem_map.mpr ⟨r, h r hr, rfl⟩

theorem RenOK.fn (h : RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ') (pc : Scope) (vs : List VTy) (cs : List CTy) :
    RenOK (upScopeSubst σs) (upRen vs.length ρv) (upRen cs.length ρc)
      (.call 0 :: Scope.shift s) (shiftAbortEnv A) ((vs ++ Γ).map VTy.shift) (enterContext pc cs Δ)
      (.call 0 :: Scope.shift s') (shiftAbortEnv A')
      ((VTys.scopeSubst σs vs ++ Γ').map VTy.shift)
      (enterContext (Scope.subst σs pc) (CTys.scopeSubst σs cs) Δ') where
  scope := by
    rw [Scope.subst_cons, Scope.subst_call, upScopeSubst_shift]
    intro x hx
    rcases List.mem_append.mp hx with hx | hx
    · simp [upScopeSubst] at hx; subst hx; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (Scope.shift_mono h.scope _ hx)
  abort := by
    intro l t hm hs
    rw [shiftAbortEnv_lookup] at hm ⊢
    cases hA : A.lookup l with
    | none => rw [hA] at hm; cases hm
    | some t0 =>
      rw [hA] at hm; cases hm
      rw [h.abort l t0 hA (abort_mem_shift hs), Option.map_some, shift_upScopeSubst_vty]
  vals := by
    intro i t hi
    obtain ⟨t0, ht0, rfl⟩ := lookup_map hi
    have := lookup_append_upRen h.vals vs i t0 ht0
    rw [← VTys.scopeSubst_eq_map] at this
    rw [List.getElem?_map, this, shift_upScopeSubst_vty]; rfl
  comps := by
    intro i sc q hi
    rcases enterContext_lookup hi with ⟨hn, rfl, c, hc, rfl⟩ | ⟨hn, sc0, q0, hq, rfl, rfl⟩
    · refine ⟨.call 0 :: Scope.shift (Scope.subst σs pc), ?_, ?_⟩
      · have hc' : (CTys.scopeSubst σs cs)[i]? = some (c.scopeSubst σs) := by
          rw [CTys.scopeSubst_eq_map, List.getElem?_map, hc]; rfl
        simp only [upRen, Core.upRen, hn, ↓reduceIte]
        rw [enterContext_param hc', shift_upScopeSubst_cty]
      · rw [Scope.subst_cons, Scope.subst_call, upScopeSubst_shift]
        simp [upScopeSubst]; exact fun _ h => h
    · obtain ⟨sc', hd', hm⟩ := h.comps _ _ _ hq
      refine ⟨Scope.shift sc', ?_, ?_⟩
      · have hn' : ¬ i < cs.length := by omega
        simp only [upRen, Core.upRen, hn', ↓reduceIte]
        have hl : (CTys.scopeSubst σs cs).length = cs.length := by
          rw [CTys.scopeSubst_eq_map, List.length_map]
        have he := enterContext_outer (pc := Scope.subst σs pc) (cs := CTys.scopeSubst σs cs) hd'
        rw [hl] at he
        rw [he, shift_upScopeSubst_cty]
      · rw [upScopeSubst_shift]; exact Scope.shift_mono hm

theorem Fields.fst_ren (σ : Nat → Scope) (ρv ρc : Nat → Nat) (fs : List (String × Comp)) :
    (Fields.scopeSubst σ (Fields.rename ρv ρc fs)).map Prod.fst = fs.map Prod.fst := by
  induction fs with
  | nil => rfl
  | cons f fs ih => obtain ⟨t, b⟩ := f; simp [Fields.rename, Fields.scopeSubst, ih]

theorem Cases.mem_ren {σ : Nat → Scope} {ρv ρc : Nat → Nat} {bs : List (Pat × Comp)}
    (h : (p, b) ∈ bs) :
    (p, (b.rename (upRen p.arity ρv) (upRen 0 ρc)).scopeSubst σ) ∈
      Cases.scopeSubst σ (Cases.rename ρv ρc bs) := by
  induction bs with
  | nil => cases h
  | cons pb bs ih =>
    obtain ⟨p0, b0⟩ := pb
    simp only [Cases.rename, Cases.scopeSubst]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem Clauses.mem_ren {σ : Nat → Scope} {ρv ρc : Nat → Nat} {cs : List Clause}
    (h : Clause.mk a op ts' b' ∈ Clauses.scopeSubst σ (Clauses.rename ρv ρc cs)) :
    ∃ ts b, Clause.mk a op ts b ∈ cs ∧ ts' = VTys.scopeSubst σ ts ∧
      b' = (b.rename (upRen ts.length ρv) (upRen 0 ρc)).scopeSubst σ := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.rename, Clauses.scopeSubst] at h
    rcases List.mem_cons.mp h with he | h
    · simp only [Clause.mk.injEq] at he
      obtain ⟨rfl, rfl, rfl, rfl⟩ := he
      exact ⟨ts0, b0, List.mem_cons_self, rfl, rfl⟩
    · obtain ⟨ts, b, hm, h1, h2⟩ := ih h
      exact ⟨ts, b, List.mem_cons_of_mem _ hm, h1, h2⟩

theorem Clauses.mem_ren_of {σ : Nat → Scope} {ρv ρc : Nat → Nat} {cs : List Clause}
    (h : Clause.mk a op ts b ∈ cs) :
    Clause.mk a op (VTys.scopeSubst σ ts) ((b.rename (upRen ts.length ρv) (upRen 0 ρc)).scopeSubst σ)
      ∈ Clauses.scopeSubst σ (Clauses.rename ρv ρc cs) := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.rename, Clauses.scopeSubst]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem Clauses.keys_ren (σ : Nat → Scope) (ρv ρc : Nat → Nat) (cs : List Clause) :
    Clauses.keys (Clauses.scopeSubst σ (Clauses.rename ρv ρc cs)) = Clauses.keys cs := by
  induction cs with
  | nil => rfl
  | cons c cs ih => obtain ⟨a, op, ts, b⟩ := c; simp_all [Clauses.scopeSubst, Clauses.rename, Clauses.keys, Clause.key]

theorem Clauses.frameFree_mem {cs : List Clause} (h : Clauses.FrameFree cs)
    (hm : Clause.mk a op ts b ∈ cs) : Unified.FrameFree b := by
  induction cs with
  | nil => cases hm
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    rcases List.mem_cons.mp hm with he | hm
    · cases he; exact h.1
    · exact ih h.2 hm

theorem Scope.labels_mono {s t : Scope} (h : Included s t) :
    Included (Scope.labels s) (Scope.labels t) := by
  intro l hl
  obtain ⟨r, hr, hl⟩ := List.mem_flatMap.mp hl
  exact List.mem_flatMap.mpr ⟨r, h r hr, hl⟩

theorem capTypes_length (l : Nat) (ns : List (String × String)) : (capTypes l ns).length = ns.length := by
  simp [capTypes]

theorem VWF.empty_mono (h : VWF [] [] t) (s : Scope) : VWF s [] t :=
  VWF.mono (fun _ h => (List.not_mem_nil h).elim) (fun _ h => h) h

theorem operation_unique (hsig : sig.WellFormed) (h : OperationAt sig cap op o)
    (h' : OperationAt sig cap op o') : o = o' := by
  obtain ⟨d, hd, hn, ho, hop⟩ := h
  obtain ⟨d', hd', hn', ho', hop'⟩ := h'
  have he := Core.named_unique Capability.name hsig.1 hd hd' (hn.trans hn'.symm)
  subst d'
  exact Core.named_unique Operation.name (hsig.2.2 d hd).1 ho ho' (hop.trans hop'.symm)

set_option linter.unusedSectionVars false in
section
variable {sig : Signature} (hsig : sig.WellFormed) (hcl : SigClosed sig)
include hsig hcl

mutual
theorem ValTy.ren : ValTy sig s A Γ Δ v t → v.FrameFree → RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    ValTy sig s' A' Γ' Δ' ((v.rename ρv ρc).scopeSubst σs) (t.scopeSubst σs)
  | .var hi hw, _, h => .var (h.vals _ _ hi) (VWF.mono h.scope (fun _ x => x) (VWF.scopeSubst σs hw))
  | .tag, _, _ => .tag
  | .cap hm, _, h => .cap (h.scope _ (Scope.mem_subst hm (by intro k hk; cases hk)))
  | .tuple hv, ff, h => .tuple (ValsTy.ren hv ff h)
  | .thunk hi hw hb, ff, h =>
    .thunk (Included.trans' (Scope.subst_mono hi) h.scope) (CWF.scopeSubst σs hw)
      (.effects (CompTy.ren hb ff (h.thunk _ hi)) (capEffects_subst σs _))
  | .roll hw hv, ff, h => by
    have := ValTy.ren hv ff h
    rw [VTy.subst_scopeSubst] at this
    exact .roll (VWF.mono h.scope (fun _ x => x) (VWF.scopeSubst σs hw)) this
  | .unroll hv hw hwu, ff, h => by
    simp only [Val.rename, Val.scopeSubst, VTy.subst_scopeSubst]
    have hwu' := VWF.mono h.scope (fun _ x => x) (VWF.scopeSubst σs hwu)
    rw [VTy.subst_scopeSubst] at hwu'
    exact .unroll (ValTy.ren hv ff h) (VWF.mono h.scope (fun _ x => x) (VWF.scopeSubst σs hw)) hwu'
  | .sub hv hs hw, ff, h =>
    .sub (ValTy.ren hv ff h) (SubV.scopeSubst σs hs) (VWF.mono h.scope (fun _ x => x) (VWF.scopeSubst σs hw))
theorem ValsTy.ren : ValsTy sig s A Γ Δ vs ts → Vals.FrameFree vs → RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    ValsTy sig s' A' Γ' Δ' (Vals.scopeSubst σs (Vals.rename ρv ρc vs)) (VTys.scopeSubst σs ts)
  | .nil, _, _ => .nil
  | .cons hv hs, ff, h => .cons (ValTy.ren hv ff.1 h) (ValsTy.ren hs ff.2 h)
theorem CompTy.ren : CompTy sig s A Γ Δ es c r → FrameFree c → RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    CompTy sig s' A' Γ' Δ' es ((c.rename ρv ρc).scopeSubst σs) (r.scopeSubst σs)
  | .var hi hd he hw, _, h => by
    obtain ⟨sc', hd', hm⟩ := h.comps _ _ _ hi
    exact .var hd' (Included.trans' hm (Included.trans' (Scope.subst_mono hd) h.scope))
      (by rw [CTy.effects_scopeSubst]; exact he)
      (CWF.mono h.scope (fun _ x => x) (CWF.scopeSubst σs hw))
  | .ret hv, ff, h => .ret (ValTy.ren hv ff h)
  | .letE hc hb, ff, h => .letE (CompTy.ren hc ff.1 h) (CompTy.ren hb ff.2 (h.append [_]))
  | .force hv, ff, h => .force (ValTy.ren hv ff h)
  | .fn pc hpc hcs hw hb, ff, h => by
    have := CompTy.ren hb ff (h.fn pc _ _)
    rw [shift_upScopeSubst_cty] at this
    exact .fn _ (Included.trans' (Scope.subst_mono hpc) h.scope) (CWFs.scopeSubst σs hcs)
      (CWF.mono h.scope (fun _ x => x) (CWF.scopeSubst σs hw)) this
  | .app hf he hv hc, ff, h => .app (CompTy.ren hf ff.1 h) he (ValsTy.ren hv ff.2.1 h) (CompsTy.ren hc ff.2.2 h)
  | .global hf hr hv hi hw, ff, h => by
    have hv' := ValsTy.ren hv ff h
    rw [refs_cap_scopeSubst] at hv'
    have hw' := CWF.mono h.scope (fun _ x => x) (CWF.scopeSubst σs hw)
    simp only [Comp.rename, Comp.scopeSubst, hcl _ hf] at hw' ⊢
    refine .global hf hr hv' ?_ hw'
    have := Included.trans' (Scope.subst_mono hi) h.scope
    rwa [refScope_subst] at this
  | .bundle hf hn, ff, h => .bundle (FieldsTy.ren hf ff h) (by rw [Fields.fst_ren]; exact hn)
  | .bundleApp hc hm, ff, h => by
    refine .bundleApp (CompTy.ren hc ff h) ?_
    rw [TypeFields.scopeSubst_eq_map]
    exact List.mem_map.mpr ⟨_, hm, rfl⟩
  | .matchE hv he hc, ff, h => by
    refine .matchE (ValTy.ren hv ff.1 h) ?_ (CasesTy.ren hc ff.2 h)
    intro w hw
    obtain ⟨p, b, caps, hm, hmatch⟩ := he w (shape_scopeSubst σs hw)
    exact ⟨p, _, caps, Cases.mem_ren hm, hmatch⟩
  | .dup hv hb, ff, h => .dup (ValTy.ren hv ff.1 h) (CompTy.ren hb ff.2 (h.append [_]))
  | .drop hv, ff, h => .drop (ValTy.ren hv ff h)
  | .handler hw hn hc, ff, h =>
    .handler (VWF.mono h.scope (fun _ x => x) (VWF.scopeSubst σs hw)) hn (ClausesTy.ren hc ff h)
  | @CompTy.withE _ _ r bs A Γ Δ es b L hw hn hh hb, ff, h => by
    simp only [Comp.rename, Comp.scopeSubst, CTy.scopeSubst]
    refine .withE L (VWF.mono h.scope (fun _ x => x) (VWF.scopeSubst σs hw))
      (by rw [Bindings.names_scopeSubst, Bindings.names_rename]; exact hn)
      (BlockHandlersIndependent.ren hh ff.1 h) ?_
    intro l hL hl
    have hl0 : l ∉ Scope.labels _ := fun hm => hl (Scope.labels_mono h.scope _ (Scope.labels_subst σs _ _ hm))
    have hren := (h.withScope (capScope l (Bindings.names bs)) (Scope.subst_callFree σs (by
      intro k hk; simp [capScope, capRefs, Effects.capRefs] at hk)) (fun k => capScope_no_abort l k _)).append (capTypes l (Bindings.names bs))
    have := CompTy.ren (hb l hL hl0) ff.2 hren
    rw [capTypes_scopeSubst, capTypes_length] at this
    rw [Bindings.names_scopeSubst, Bindings.names_rename]
    exact this
  | .abortAt ha hm hv, ff, h =>
    .abortAt (h.abort _ _ ha hm) (h.scope _ (Scope.mem_subst hm (by intro k hk; cases hk))) (ValTy.ren hv ff h)
  | .perform hv ho hvs hw, ff, h => by
    have hvs' := ValsTy.ren hvs ff.2 h
    rw [operation_params_fixed hsig ho] at hvs'
    simp only [CTy.scopeSubst, operation_result_fixed hsig ho]
    exact .perform (ValTy.ren hv ff.1 h) ho hvs'
      (VWF.empty_mono (operation_closed hsig ho).2 _)
  | .frame _ _ _ _ _, ff, _ => ff.elim
  | .sub hc hs hw, ff, h =>
    .sub (CompTy.ren hc ff h) (SubC.scopeSubst σs hs) (CWF.mono h.scope (fun _ x => x) (CWF.scopeSubst σs hw))
  | .effects hc he, ff, h => .effects (CompTy.ren hc ff h) he
theorem CompsTy.ren : CompsTy sig s A Γ Δ cs rs → Comps.FrameFree cs → RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    CompsTy sig s' A' Γ' Δ' (Comps.scopeSubst σs (Comps.rename ρv ρc cs)) (CTys.scopeSubst σs rs)
  | .nil, _, _ => .nil
  | .cons hc hs, ff, h => by
    have := CompTy.ren hc ff.1 h
    rw [← CTy.effects_scopeSubst σs] at this
    exact .cons this (CompsTy.ren hs ff.2 h)
theorem FieldsTy.ren : FieldsTy sig s A Γ Δ es fs ts → Fields.FrameFree fs → RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    FieldsTy sig s' A' Γ' Δ' es (Fields.scopeSubst σs (Fields.rename ρv ρc fs)) (TypeFields.scopeSubst σs ts)
  | .nil, _, _ => .nil
  | .cons hc hs, ff, h => .cons (CompTy.ren hc ff.1 h) (FieldsTy.ren hs ff.2 h)
theorem CasesTy.ren : CasesTy sig s A Γ Δ es t bs r → Cases.FrameFree bs → RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    CasesTy sig s' A' Γ' Δ' es (t.scopeSubst σs) (Cases.scopeSubst σs (Cases.rename ρv ρc bs)) (r.scopeSubst σs)
  | .nil, _, _ => .nil
  | .cons hp hb hs, ff, h => by
    have := CompTy.ren hb ff.1 (h.append _)
    rw [patternBindings_length, ← patternBindings_scopeSubst] at this
    exact .cons hp this (CasesTy.ren hs ff.2 h)
theorem ClausesTy.ren : ClausesTy sig s A Γ Δ es r cs caps → Clauses.FrameFree cs →
    RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    ClausesTy sig s' A' Γ' Δ' es (r.scopeSubst σs) (Clauses.scopeSubst σs (Clauses.rename ρv ρc cs)) caps
  | .mk L declared sound complete bodies keys, ff, h => by
    refine .mk L declared ?_ ?_ ?_ ?_
    · intro cap op ts b hm
      obtain ⟨ts0, b0, hm0, rfl, rfl⟩ := Clauses.mem_ren hm
      obtain ⟨hc, o, ho, rfl⟩ := sound _ _ _ _ hm0
      exact ⟨hc, o, ho, operation_params_fixed hsig ho σs⟩
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      have := Clauses.mem_ren_of (σ := σs) (ρv := ρv) (ρc := ρc) hb
      rw [operation_params_fixed hsig ho] at this
      exact ⟨_, this⟩
    · intro cap op o b hc ho hm l hL hl
      obtain ⟨ts0, b0, hm0, hts, rfl⟩ := Clauses.mem_ren hm
      obtain ⟨_, o', ho', rfl⟩ := sound _ _ _ _ hm0
      have := operation_unique hsig ho ho'
      subst this
      have hl0 : l ∉ Scope.labels s :=
        fun hm => hl (Scope.labels_mono h.scope _ (Scope.labels_subst σs _ _ hm))
      have := CompTy.ren (bodies cap op o b0 hc ho hm0 l hL hl0)
        ((Comp.frameFree_labelAbort b0 l).mpr (Clauses.frameFree_mem ff hm0)) ((h.clause l r).append o.params)
      rw [← Comp.labelAbort_rename, ← Comp.labelAbort_scopeSubst, ← VTys.scopeSubst_eq_map,
        operation_params_fixed hsig ho] at this
      simpa only [CTy.scopeSubst, operation_result_fixed hsig ho] using this
    · rw [Clauses.keys_ren]; exact keys
theorem BlockHandlersIndependent.ren : BlockHandlersIndependent sig s A Γ Δ es r bs →
    Bindings.FrameFree bs → RenOK σs ρv ρc s A Γ Δ s' A' Γ' Δ' →
    BlockHandlersIndependent sig s' A' Γ' Δ' es (r.scopeSubst σs)
      (Bindings.scopeSubst σs (Bindings.rename ρv ρc bs))
  | .nil, _, _ => .nil
  | .cons hh hb, ff, h => .cons (CompTy.ren hh ff.1 h) (BlockHandlersIndependent.ren hb ff.2 h)
end
end

end Lumo.Soundness.Unified
