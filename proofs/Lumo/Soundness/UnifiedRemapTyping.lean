import Lumo.Soundness.UnifiedRemapTerms

set_option linter.unusedSimpArgs false

/-! Typing follows a resource map: relabelling abort boundaries and specializing
capability parameters preserve the typing of frame-free terms. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- Top-level function types follow the map through their capability arguments. -/
def SigStable (sig : Signature) (g : CapRef → CapRef) (f : Nat → Nat) : Prop :=
  ∀ fn ∈ sig.functions, ∀ refs, References fn.capabilities refs →
    (fn.type refs).remap g f = fn.type (refs.map g)

section
variable {g : CapRef → CapRef} {f : Nat → Nat} (hg : RemapOK g f)
include hg

theorem capRefs_remap (l : Nat) (ns : List (String × String)) :
    (capRefs l ns).map g = capRefs (f l) ns := by
  simp [capRefs, Effects.capRefs, hg.loc]

theorem capScope_remap (l : Nat) (ns : List (String × String)) :
    Scope.remap g f (capScope l ns) = capScope (f l) ns := by
  simp [capScope, Scope.remap, Resource.remap, capRefs, Effects.capRefs, hg.loc]

theorem capTypes_remap (l : Nat) (ns : List (String × String)) :
    (capTypes l ns).map (VTy.remap g f) = capTypes (f l) ns := by
  simp [capTypes, VTy.remap, hg.loc]

theorem labels_remap {s : Scope} {l : Nat} (h : l ∈ Scope.labels s) : f l ∈ Scope.labels (Scope.remap g f s) := by
  obtain ⟨r, hr, hl⟩ := List.mem_flatMap.mp h
  refine List.mem_flatMap.mpr ⟨_, Scope.mem_remap hr, ?_⟩
  cases r with
  | capability c =>
    cases c with
    | parameter => simp [Resource.labels, Effects.CapRef.labels] at hl
    | «local» k a c =>
      simp [Resource.labels, Effects.CapRef.labels] at hl; subst hl
      simp [Resource.remap, hg.loc, Resource.labels, Effects.CapRef.labels]
  | abort k => simp [Resource.labels] at hl; subst hl; simp [Resource.remap, Resource.labels]
  | call k => simp [Resource.labels] at hl

theorem abort_mem_remap {s : Scope} {l : Nat} :
    Resource.abort (f l) ∈ Scope.remap g f s ↔ Resource.abort l ∈ s := by
  constructor
  · intro h
    obtain ⟨r, hr, he⟩ := List.mem_map.mp h
    cases r with
    | capability c => simp [Resource.remap] at he
    | abort k => simp [Resource.remap] at he; rwa [hg.inj _ _ he] at hr
    | call k => simp [Resource.remap] at he
  · exact fun h => Scope.mem_remap (r := .abort l) h

theorem lookup_remap (A : AbortEnv) (l : Nat) :
    (AbortEnv.remap g f A).lookup (f l) = (A.lookup l).map (VTy.remap g f) := by
  induction A with
  | nil => rfl
  | cons e A ih =>
    obtain ⟨k, u⟩ := e
    by_cases hk : l = k
    · subst hk
      simp only [AbortEnv.remap, List.map_cons]
      rw [AbortEnv.lookup_cons_self, AbortEnv.lookup_cons_self]; rfl
    · have hk' : f l ≠ f k := fun h => hk (hg.inj _ _ h)
      simp only [AbortEnv.remap, List.map_cons] at ih ⊢
      rw [AbortEnv.lookup_cons_ne _ _ hk', AbortEnv.lookup_cons_ne _ _ hk, ih]

theorem restrict_remap (A : AbortEnv) (captures : Scope) :
    AbortEnv.restrict (AbortEnv.remap g f A) (Scope.remap g f captures) =
      AbortEnv.remap g f (AbortEnv.restrict A captures) := by
  classical
  induction A with
  | nil => rfl
  | cons e A ih =>
    obtain ⟨k, u⟩ := e
    by_cases hm : Resource.abort k ∈ captures
    · have hm' : Resource.abort (f k) ∈ Scope.remap g f captures := (abort_mem_remap hg).mpr hm
      simp only [AbortEnv.remap, List.map_cons] at ih ⊢
      rw [AbortEnv.restrict_cons_mem _ (e := (k, u)) hm, AbortEnv.restrict_cons_mem _ (e := (f k, _)) hm',
        List.map_cons, ih]
    · have hm' : Resource.abort (f k) ∉ Scope.remap g f captures := fun h => hm ((abort_mem_remap hg).mp h)
      simp only [AbortEnv.remap, List.map_cons] at ih ⊢
      rw [AbortEnv.restrict_cons_not _ (e := (k, u)) hm, AbortEnv.restrict_cons_not _ (e := (f k, _)) hm', ih]
end

theorem shiftAbortEnv_remap (g : CapRef → CapRef) (f : Nat → Nat) (A : AbortEnv) :
    shiftAbortEnv (AbortEnv.remap g f A) = AbortEnv.remap g f (shiftAbortEnv A) := by
  simp only [shiftAbortEnv, AbortEnv.remap, List.map_map]
  congr 1; funext e; simp [VTy.remap_shift]

theorem enterContext_remap (g : CapRef → CapRef) (f : Nat → Nat) (pc : Scope) (cs : List CTy)
    (Δ : ComputationContext) :
    ComputationContext.remap g f (enterContext pc cs Δ) =
      enterContext (Scope.remap g f pc) (CTys.remap g f cs) (ComputationContext.remap g f Δ) := by
  simp only [ComputationContext.remap, enterContext, List.map_append, List.map_map, CTys.remap_eq_map]
  congr 1
  · congr 1; funext c
    simp only [Function.comp_apply, List.map_cons, Resource.remap, CTy.remap_shift, Prod.mk.injEq,
      List.cons.injEq, true_and, and_true]
    exact congrArg (List.cons (Resource.call 0)) (Scope.remap_shift g f pc)
  · congr 1; funext e; simp [CTy.remap_shift, Scope.remap_shift]

theorem refScope_remap (g : CapRef → CapRef) (f : Nat → Nat) (refs : EffectSet) :
    Scope.remap g f (refScope refs) = refScope (refs.map g) := by
  simp [refScope, Scope.remap, Resource.remap]

theorem refs_cap_remap (g : CapRef → CapRef) (f : Nat → Nat) (refs : EffectSet) :
    VTys.remap g f (refs.map VTy.cap) = (refs.map g).map VTy.cap := by
  rw [VTys.remap_eq_map]; simp [VTy.remap]

theorem resumption_remap (g : CapRef → CapRef) (f : Nat → Nat) (s : Scope) :
    ResumptionScope (Scope.remap g f s) = Scope.remap g f (ResumptionScope s) := by
  simp only [ResumptionScope, Scope.remap, List.filter_map]
  congr 1; congr 1; funext r; cases r <;> rfl

theorem capEffects_remap (g : CapRef → CapRef) (f : Nat → Nat) (s : Scope) (h : Resource → Option CapRef)
    (hc : ∀ c, h (.capability c) = some c) (ha : ∀ l, h (.abort l) = none) (hk : ∀ k, h (.call k) = none) :
    (Scope.remap g f s).filterMap h = (s.filterMap h).map g := by
  induction s with
  | nil => rfl
  | cons r s ih =>
    cases r <;> simp_all [Scope.remap, Resource.remap, List.filterMap_cons]

theorem map_remap_shift (g : CapRef → CapRef) (f : Nat → Nat) (vs Γ : List VTy) :
    List.map (VTy.remap g f ∘ VTy.shift) (vs ++ Γ) =
      List.map VTy.shift (VTys.remap g f vs ++ List.map (VTy.remap g f) Γ) := by
  rw [VTys.remap_eq_map, ← List.map_append, List.map_map]
  congr 1; funext t; simp [VTy.remap_shift]

theorem lookup_map_remap {α β : Type} (h : α → β) (xs : List α) (i : Nat) {x : α} (hx : xs[i]? = some x) :
    (xs.map h)[i]? = some (h x) := by
  rw [List.getElem?_map, hx]; rfl

theorem Cases.mem_remap {g : CapRef → CapRef} {f : Nat → Nat} {bs : List (Pat × Comp)}
    (h : (p, b) ∈ bs) : (p, b.remap g f) ∈ Cases.remap g f bs := by
  induction bs with
  | nil => cases h
  | cons pb bs ih =>
    obtain ⟨p0, b0⟩ := pb
    simp only [Cases.remap]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem Clauses.keys_remap (g : CapRef → CapRef) (f : Nat → Nat) (cs : List Clause) :
    Clauses.keys (Clauses.remap g f cs) = Clauses.keys cs := by
  induction cs with
  | nil => rfl
  | cons c cs ih => obtain ⟨a, op, ts, b⟩ := c; simp_all [Clauses.remap, Clauses.keys, Clause.key]

theorem Clauses.mem_remap {g : CapRef → CapRef} {f : Nat → Nat} {cs : List Clause}
    (h : Clause.mk a op ts' b' ∈ Clauses.remap g f cs) :
    ∃ ts b, Clause.mk a op ts b ∈ cs ∧ ts' = VTys.remap g f ts ∧ b' = b.remap g f := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.remap] at h
    rcases List.mem_cons.mp h with he | h
    · simp only [Clause.mk.injEq] at he
      obtain ⟨rfl, rfl, rfl, rfl⟩ := he
      exact ⟨ts0, b0, List.mem_cons_self, rfl, rfl⟩
    · obtain ⟨ts, b, hm, h1, h2⟩ := ih h
      exact ⟨ts, b, List.mem_cons_of_mem _ hm, h1, h2⟩

theorem Clauses.mem_remap_of {g : CapRef → CapRef} {f : Nat → Nat} {cs : List Clause}
    (h : Clause.mk a op ts b ∈ cs) : Clause.mk a op (VTys.remap g f ts) (b.remap g f) ∈ Clauses.remap g f cs := by
  induction cs with
  | nil => cases h
  | cons c cs ih =>
    obtain ⟨a0, op0, ts0, b0⟩ := c
    simp only [Clauses.remap]
    rcases List.mem_cons.mp h with he | h
    · cases he; exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (ih h)

theorem RemapOK.choose (hg : RemapOK g f) (L : List Nat) :
    ∃ L' : List Nat, ∀ l, l ∉ L' → ∀ s : Scope, l ∉ Scope.labels (Scope.remap g f s) →
      ∃ l0, f l0 = l ∧ l0 ∉ L ∧ l0 ∉ Scope.labels s := by
  obtain ⟨L', hL'⟩ := hg.fresh L
  refine ⟨L', fun l hl s hs => ?_⟩
  obtain ⟨l0, rfl, hl0⟩ := hL' l hl
  exact ⟨l0, rfl, hl0, fun h => hs (labels_remap hg h)⟩

theorem cap_ref_mem (h : ValTy sig s A Γ Δ v (.cap ref)) : Resource.capability ref ∈ s := by
  cases h.regular with | cap hm => exact hm

theorem CapOK.mono (h : CapOK g s) (hi : Included t s) : CapOK g t := fun c hc => h c (hi _ hc)

theorem CapOK.fn (h : CapOK g s) : CapOK g (.call 0 :: Scope.shift s) := by
  intro c hc
  rcases List.mem_cons.mp hc with hc | hc
  · cases hc
  · obtain ⟨r, hr, he⟩ := List.mem_map.mp hc
    cases r with
    | capability c0 => simp only [Resource.shift, Resource.capability.injEq] at he; subst he; exact h _ hr
    | abort _ => simp [Resource.shift] at he
    | call _ => simp [Resource.shift] at he

theorem CapOK.abort (h : CapOK g s) (l : Nat) : CapOK g (.abort l :: s) := by
  intro c hc
  rcases List.mem_cons.mp hc with hc | hc
  · cases hc
  · exact h c hc

theorem CapOK.capScope (hg : RemapOK g f) (h : CapOK g s) (l : Nat) (ns : List (String × String)) :
    CapOK g (capScope l ns ++ s) := by
  intro c hc
  rcases List.mem_append.mp hc with hc | hc
  · unfold Unified.capScope at hc
    obtain ⟨x, hx, he⟩ := List.mem_map.mp hc
    cases he
    obtain ⟨⟨a, cap⟩, _, rfl⟩ := List.mem_map.mp hx
    rw [hg.loc]; rfl
  · exact h c hc

set_option linter.unusedSectionVars false in
section
variable {sig : Signature} {g : CapRef → CapRef} {f : Nat → Nat}
  (hg : RemapOK g f) (hsig : sig.WellFormed) (hst : SigStable sig g f)
include hg hsig hst

mutual
theorem ValTy.remap : ValTy sig s A Γ Δ v t → v.FrameFree → CapOK g s →
    ValTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (v.remap g f) (t.remap g f)
  | .var hi hw, _, hk => .var (lookup_map_remap _ _ _ hi) (VWF.remap g f hw)
  | .tag, _, hk => .tag
  | @ValTy.cap _ l a c _ _ _ _ hm, _, hk => by
    have := Scope.mem_remap (g := g) (f := f) hm
    simp only [Resource.remap, hg.loc] at this
    simp only [Val.remap, VTy.remap, hg.loc]
    exact .cap this
  | .tuple hv, ff, hk => .tuple (ValsTy.remap hv ff hk)
  | .thunk hi hw hb, ff, hk => by
    have := CompTy.remap hb ff (hk.mono hi)
    rw [← restrict_remap hg, ← capEffects_remap _ _ _ _ (fun _ => rfl) (fun _ => rfl) (fun _ => rfl)] at this
    exact .thunk (Included.remap hi) (CWF.remap g f hw) this
  | .roll hw hv, ff, hk => by
    have := ValTy.remap hv ff hk
    rw [VTy.remap_subst] at this
    exact .roll (VWF.remap g f hw) this
  | .unroll hv hw hwu, ff, hk => by
    simp only [Val.remap, VTy.remap_subst]
    have hwu' := VWF.remap (g := g) (f := f) hwu
    rw [VTy.remap_subst] at hwu'
    exact .unroll (ValTy.remap hv ff hk) (VWF.remap g f hw) hwu'
  | .sub hv hs hw, ff, hk => .sub (ValTy.remap hv ff hk) (SubV.remap g f hs) (VWF.remap g f hw)
theorem ValsTy.remap : ValsTy sig s A Γ Δ vs ts → Vals.FrameFree vs → CapOK g s →
    ValsTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (Vals.remap g f vs) (VTys.remap g f ts)
  | .nil, _, hk => .nil
  | .cons hv hs, ff, hk => .cons (ValTy.remap hv ff.1 hk) (ValsTy.remap hs ff.2 hk)
theorem CompTy.remap : CompTy sig s A Γ Δ es c r → FrameFree c → CapOK g s →
    CompTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (es.map g) (c.remap g f) (r.remap g f)
  | .var hi hd he hw, _, hk => by
    refine .var (lookup_map_remap _ _ _ hi) (Included.remap hd) ?_ (CWF.remap g f hw)
    rw [CTy.effects_remap]; exact Included.map' g he
  | .ret hv, ff, hk => .ret (ValTy.remap hv ff hk)
  | .letE hc hb, ff, hk => .letE (CompTy.remap hc ff.1 hk) (CompTy.remap hb ff.2 hk)
  | .force hv, ff, hk => .force (ValTy.remap hv ff hk)
  | .fn pc hpc hcs hw hb, ff, hk => by
    have := CompTy.remap hb ff hk.fn
    rw [show Scope.remap g f (Resource.call 0 :: Scope.shift s) = Resource.call 0 :: Scope.shift (Scope.remap g f s)
      from congrArg (List.cons (Resource.call 0)) (Scope.remap_shift g f s)] at this
    rw [← shiftAbortEnv_remap, List.map_map, enterContext_remap, CTy.remap_shift] at this
    rw [map_remap_shift] at this
    exact .fn _ (Included.remap hpc) (CWFs.remap g f hcs) (CWF.remap g f hw) this
  | .app hf he hv hc, ff, hk =>
    .app (CompTy.remap hf ff.1 hk) (Included.map' g he) (ValsTy.remap hv ff.2.1 hk) (CompsTy.remap hc ff.2.2 hk)
  | @CompTy.global _ fn refs _ _ _ _ caps _ hf hr hv hi hw, ff, hk => by
    have hv' := ValsTy.remap hv ff hk
    rw [refs_cap_remap] at hv'
    have hw' := CWF.remap (g := g) (f := f) hw
    rw [hst fn hf refs hr] at hw'
    have hr' : References fn.capabilities (refs.map g) := by
      unfold References at hr ⊢; rw [← hr, List.map_map]
      refine List.map_congr_left fun c hc => hk c (hi _ ?_)
      simp [refScope, hc]
    have hi' := Included.remap (g := g) (f := f) hi
    rw [refScope_remap] at hi'
    simp only [Comp.remap, hst fn hf refs hr]
    exact .global hf hr' hv' hi' hw'
  | .bundle hf hn, ff, hk => .bundle (FieldsTy.remap hf ff hk) (by rw [Fields.fst_remap]; exact hn)
  | .bundleApp hc hm, ff, hk => by
    refine .bundleApp (CompTy.remap hc ff hk) ?_
    rw [TypeFields.remap_eq_map]
    exact List.mem_map.mpr ⟨_, hm, rfl⟩
  | .matchE hv he hc, ff, hk => by
    refine .matchE (ValTy.remap hv ff.1 hk) ?_ (CasesTy.remap hc ff.2 hk)
    intro w hw
    obtain ⟨p, b, caps, hm, hmatch⟩ := he w (shape_remap g f hw)
    exact ⟨p, _, caps, Cases.mem_remap hm, hmatch⟩
  | .dup hv hb, ff, hk => .dup (ValTy.remap hv ff.1 hk) (CompTy.remap hb ff.2 hk)
  | .drop hv, ff, hk => .drop (ValTy.remap hv ff hk)
  | .handler hw hn hc, ff, hk => .handler (VWF.remap g f hw) hn (ClausesTy.remap hc ff hk)
  | @CompTy.withE _ _ r bs A Γ Δ es b L hw hn hh hb, ff, hk => by
    obtain ⟨L', hL'⟩ := hg.choose L
    simp only [Comp.remap, CTy.remap]
    refine .withE L' (VWF.remap g f hw) (by rw [Bindings.names_remap]; exact hn)
      (BlockHandlersIndependent.remap hh ff.1 hk) ?_
    intro l hl hs
    obtain ⟨l0, rfl, hl0, hs0⟩ := hL' l hl s hs
    have := CompTy.remap (hb l0 hl0 hs0) ff.2 (hk.capScope hg l0 _)
    rw [Scope.remap_append, capScope_remap hg, List.map_append, capTypes_remap hg, List.map_append,
      capRefs_remap hg] at this
    rw [Bindings.names_remap]
    exact this
  | .abortAt ha hm hv, ff, hk => by
    refine .abortAt ?_ ((abort_mem_remap hg).mpr hm) (ValTy.remap hv ff hk)
    rw [lookup_remap hg, ha]; rfl
  | .perform hv ho hvs hw, ff, hk => by
    have hv' := ValTy.remap hv ff.1 hk
    have hvs' := ValsTy.remap hvs ff.2 hk
    have hop := (operation_closed hsig ho)
    rw [VTys.remap_closed g f hop.1] at hvs'
    simp only [CTy.remap, VTy.remap_closed g f hop.2, Comp.remap]
    simp only [VTy.remap] at hv'
    exact .perform hv' (by rw [hk _ (cap_ref_mem hv)]; exact ho) hvs' (VWF.empty_mono hop.2 _)
  | .frame _ _ _ _ _, ff, hk => ff.elim
  | .sub hc hs hw, ff, hk => .sub (CompTy.remap hc ff hk) (SubC.remap g f hs) (CWF.remap g f hw)
  | .effects hc he, ff, hk => .effects (CompTy.remap hc ff hk) (Included.map' g he)
theorem CompsTy.remap : CompsTy sig s A Γ Δ cs rs → Comps.FrameFree cs → CapOK g s →
    CompsTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (Comps.remap g f cs) (CTys.remap g f rs)
  | .nil, _, hk => .nil
  | .cons hc hs, ff, hk => by
    have := CompTy.remap hc ff.1 hk
    rw [← CTy.effects_remap] at this
    exact .cons this (CompsTy.remap hs ff.2 hk)
theorem FieldsTy.remap : FieldsTy sig s A Γ Δ es fs ts → Fields.FrameFree fs → CapOK g s →
    FieldsTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (es.map g) (Fields.remap g f fs) (TypeFields.remap g f ts)
  | .nil, _, hk => .nil
  | .cons hc hs, ff, hk => .cons (CompTy.remap hc ff.1 hk) (FieldsTy.remap hs ff.2 hk)
theorem CasesTy.remap : CasesTy sig s A Γ Δ es t bs r → Cases.FrameFree bs → CapOK g s →
    CasesTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (es.map g) (t.remap g f) (Cases.remap g f bs) (r.remap g f)
  | .nil, _, hk => .nil
  | .cons hp hb hs, ff, hk => by
    have := CompTy.remap hb ff.1 hk
    rw [List.map_append, ← patternBindings_remap] at this
    exact .cons hp this (CasesTy.remap hs ff.2 hk)
theorem ClausesTy.remap : ClausesTy sig s A Γ Δ es r cs caps → Clauses.FrameFree cs → CapOK g s →
    ClausesTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (es.map g) (r.remap g f) (Clauses.remap g f cs) caps
  | .mk L declared sound complete bodies keys, ff, hk => by
    obtain ⟨L', hL'⟩ := hg.choose L
    refine .mk L' declared ?_ ?_ ?_ (by rw [Clauses.keys_remap]; exact keys)
    · intro cap op ts b hm
      obtain ⟨ts0, b0, hm0, rfl, rfl⟩ := Clauses.mem_remap hm
      obtain ⟨hc, o, ho, rfl⟩ := sound _ _ _ _ hm0
      exact ⟨hc, o, ho, VTys.remap_closed g f (operation_closed hsig ho).1⟩
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      have := Clauses.mem_remap_of (g := g) (f := f) hb
      rw [VTys.remap_closed g f (operation_closed hsig ho).1] at this
      exact ⟨_, this⟩
    · intro cap op o b hc ho hm l hl hs
      obtain ⟨ts0, b0, hm0, hts, rfl⟩ := Clauses.mem_remap hm
      obtain ⟨_, o', ho', rfl⟩ := sound _ _ _ _ hm0
      have := operation_unique hsig ho ho'
      subst this
      obtain ⟨l0, rfl, hl0, hs0⟩ := hL' l hl s hs
      have := CompTy.remap (bodies cap op o b0 hc ho hm0 l0 hl0 hs0)
        ((Comp.frameFree_labelAbort b0 l0).mpr (Clauses.frameFree_mem ff hm0)) (hk.abort l0)
      rw [Comp.remap_labelAbort, List.map_append, ← VTys.remap_eq_map,
        VTys.remap_closed g f (operation_closed hsig ho).1] at this
      simp only [Scope.remap, List.map_cons, Resource.remap, AbortEnv.remap, CTy.remap,
        VTy.remap_closed g f (operation_closed hsig ho).2] at this
      exact this
theorem BlockHandlersIndependent.remap : BlockHandlersIndependent sig s A Γ Δ es r bs →
    Bindings.FrameFree bs → CapOK g s →
    BlockHandlersIndependent sig (Scope.remap g f s) (AbortEnv.remap g f A) (Γ.map (VTy.remap g f))
      (ComputationContext.remap g f Δ) (es.map g) (r.remap g f) (Bindings.remap g f bs)
  | .nil, _, hk => .nil
  | .cons hh hb, ff, hk => .cons (CompTy.remap hh ff.1 hk) (BlockHandlersIndependent.remap hb ff.2 hk)
end
end

end Lumo.Soundness.Unified
