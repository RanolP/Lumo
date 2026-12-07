import Lumo.Soundness.UnifiedRemapTerms

set_option linter.unusedSimpArgs false

/-! Typing follows a resource map: relabelling abort boundaries and specializing
capability parameters preserve the typing of frame-free terms. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

mutual
theorem VTy.plain_remap (g : CapRef → CapRef) : ∀ t : VTy, (t.remap g).plain = t.plain
  | .tag _ | .bot_v | .var _ | .thunk _ | .cap _ => rfl
  | .tuple ts => by simp only [VTy.remap, VTy.plain]; exact VTys.plain_remap g ts
  | .union a b => by simp only [VTy.remap, VTy.plain, VTy.plain_remap g a, VTy.plain_remap g b]
  | .mu _ t => by simp only [VTy.remap, VTy.plain]; exact VTy.plain_remap g t
theorem VTys.plain_remap (g : CapRef → CapRef) : ∀ ts : List VTy, VTys.plain (VTys.remap g ts) = VTys.plain ts
  | [] => rfl
  | t :: ts => by simp only [VTys.remap, VTys.plain, VTy.plain_remap g t, VTys.plain_remap g ts]
end

/- Top-level function types follow the map through their capability arguments. -/
def SigStable (sig : Signature) (g : CapRef → CapRef) : Prop :=
  ∀ fn ∈ sig.functions, ∀ refs, References fn.capabilities refs →
    (fn.type refs).remap g = fn.type (refs.map g)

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
    (capTypes l ns).map (VTy.remap g) = capTypes (f l) ns := by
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
    (AbortEnv.remap g f A).lookup (f l) =
      (A.lookup l).map (fun e => (e.1.remap g, Scope.remap g f e.2)) := by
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

theorem Scope.remap_suffix {g : CapRef → CapRef} {f : Nat → Nat} {a b : Scope} (h : a <:+ b) :
    Scope.remap g f a <:+ Scope.remap g f b := h.map _

theorem capabilities_remap (g : CapRef → CapRef) (f : Nat → Nat) (s : Scope) :
    Scope.capabilities (Scope.remap g f s) = (Scope.capabilities s).map g := by
  induction s with
  | nil => rfl
  | cons r s ih => cases r <;> simp_all [Scope.capabilities, Scope.remap, Resource.remap, List.filterMap_cons]

theorem shiftAbortEnv_remap (g : CapRef → CapRef) (f : Nat → Nat) (A : AbortEnv) :
    shiftAbortEnv (AbortEnv.remap g f A) = AbortEnv.remap g f (shiftAbortEnv A) := by
  simp only [shiftAbortEnv, AbortEnv.remap, List.map_map]
  congr 1; funext e; simp [Scope.remap_shift]

theorem call_scope_remap (g : CapRef → CapRef) (f : Nat → Nat) (s : Scope) :
    Scope.remap g f (Resource.call 0 :: Scope.shift s) = Resource.call 0 :: Scope.shift (Scope.remap g f s) :=
  congrArg (List.cons (Resource.call 0)) (Scope.remap_shift g f s)

theorem enterContext_remap (g : CapRef → CapRef) (f : Nat → Nat) (m : Scope) (cs : List CTy)
    (Δ : ComputationContext) :
    ComputationContext.remap g f (enterContext m cs Δ) =
      enterContext (Scope.remap g f m) (CTys.remap g cs) (ComputationContext.remap g f Δ) := by
  simp only [ComputationContext.remap, enterContext, List.map_append, List.map_map, CTys.remap_eq_map]
  congr 1
  · congr 1; funext c; simp [call_scope_remap]
  · congr 1; funext e; simp [Scope.remap_shift]

theorem enterValues_remap (g : CapRef → CapRef) (f : Nat → Nat) (m : Scope) (vs : List VTy)
    (Γ : ValueContext) :
    ValueContext.remap g f (enterValues m vs Γ) =
      enterValues (Scope.remap g f m) (VTys.remap g vs) (ValueContext.remap g f Γ) := by
  simp only [ValueContext.remap, enterValues, List.map_append, List.map_map, VTys.remap_eq_map]
  congr 1
  · congr 1; funext c; simp [call_scope_remap]
  · congr 1; funext e; simp [Scope.remap_shift]

theorem ValueContext.remap_append_map (g : CapRef → CapRef) (f : Nat → Nat) (ts : List VTy) (m : Scope)
    (Γ : ValueContext) :
    ValueContext.remap g f (ts.map (·, m) ++ Γ) =
      (ts.map (VTy.remap g)).map (·, Scope.remap g f m) ++ ValueContext.remap g f Γ := by
  simp [ValueContext.remap, List.map_map, Function.comp_def]

theorem refScope_remap (g : CapRef → CapRef) (f : Nat → Nat) (refs : EffectSet) :
    Scope.remap g f (refScope refs) = refScope (refs.map g) := by
  simp [refScope, Scope.remap, Resource.remap]

theorem refs_cap_remap (g : CapRef → CapRef) (refs : EffectSet) :
    VTys.remap g (refs.map VTy.cap) = (refs.map g).map VTy.cap := by
  rw [VTys.remap_eq_map]; simp [VTy.remap]

theorem resumption_remap (g : CapRef → CapRef) (f : Nat → Nat) (s : Scope) :
    ResumptionScope (Scope.remap g f s) = Scope.remap g f (ResumptionScope s) := by
  simp only [ResumptionScope, Scope.remap, List.filter_map]
  congr 1; congr 1; funext r; cases r <;> rfl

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
    ∃ ts b, Clause.mk a op ts b ∈ cs ∧ ts' = VTys.remap g ts ∧ b' = b.remap g f := by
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
    (h : Clause.mk a op ts b ∈ cs) : Clause.mk a op (VTys.remap g ts) (b.remap g f) ∈ Clauses.remap g f cs := by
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

theorem cap_ref_mem (h : ValTy sig s A Γ Δ v (.cap ref) m) : Resource.capability ref ∈ s := by
  cases h.regular with | cap hm => exact h.locality.subset hm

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
  (hg : RemapOK g f) (hsig : sig.WellFormed) (hst : SigStable sig g)
include hg hsig hst

mutual
theorem ValTy.remap : ValTy sig s A Γ Δ v t m → v.FrameFree → CapOK g s →
    ValTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (v.remap g f) (t.remap g) (Scope.remap g f m)
  | .var hi hm hw, _, _ =>
    .var (lookup_map_remap _ _ _ hi) (Scope.remap_suffix hm) (VWF.remap g f hw)
  | .tag, _, _ => .tag
  | @ValTy.cap _ l a c m _ _ _ _ hc hm, _, _ => by
    have := Scope.mem_remap (g := g) (f := f) hc
    simp only [Resource.remap, hg.loc] at this
    simp only [Val.remap, VTy.remap, hg.loc]
    exact .cap this (Scope.remap_suffix hm)
  | .tuple hv, ff, hk => .tuple (ValsTy.remap hv ff hk)
  | .thunk hm hw hb, ff, hk => by
    have := CompTy.remap hb ff (hk.mono fun _ h => hm.subset h)
    rw [← restrict_remap hg, ← capabilities_remap] at this
    exact .thunk (Scope.remap_suffix hm) (CWF.remap g f hw) this
  | .roll hw hv, ff, hk => by
    have := ValTy.remap hv ff hk
    rw [VTy.remap_subst] at this
    exact .roll (VWF.remap g f hw) this
  | .unroll hv hw hwu, ff, hk => by
    simp only [Val.remap, VTy.remap_subst]
    have hwu' := VWF.remap (g := g) (f := f) hwu
    rw [VTy.remap_subst] at hwu'
    exact .unroll (ValTy.remap hv ff hk) (VWF.remap g f hw) hwu'
  | .sub hv hs hw hmm hm', ff, hk =>
    .sub (ValTy.remap hv ff hk) (SubV.remap g hs) (VWF.remap g f hw) (Scope.remap_suffix hmm)
      (Scope.remap_suffix hm')
  | .plainVar hi hp hw, _, _ =>
    .plainVar (lookup_map_remap _ _ _ hi) (by rw [VTy.plain_remap]; exact hp) (VWF.remap g f hw)
theorem ValsTy.remap : ValsTy sig s A Γ Δ vs ts m → Vals.FrameFree vs → CapOK g s →
    ValsTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (Vals.remap g f vs) (VTys.remap g ts) (Scope.remap g f m)
  | .nil, _, _ => .nil
  | .cons hv hs hm, ff, hk =>
    .cons (ValTy.remap hv ff.1 hk) (ValsTy.remap hs ff.2 hk) (Scope.remap_suffix hm)
theorem CompTy.remap : CompTy sig s A Γ Δ es c r m → FrameFree c → CapOK g s →
    CompTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (es.map g) (c.remap g f) (r.remap g) (Scope.remap g f m)
  | .var hi hsc he hw, _, _ => by
    refine .var (lookup_map_remap _ _ _ hi) (Scope.remap_suffix hsc) ?_ (CWF.remap g f hw)
    rw [CTy.effects_remap]; exact Included.map' g he
  | .ret hv, ff, hk => .ret (ValTy.remap hv ff hk)
  | .letE hc hb, ff, hk => .letE (CompTy.remap hc ff.1 hk) (CompTy.remap hb ff.2 hk)
  | .force hv, ff, hk => .force (ValTy.remap hv ff hk)
  | .fn hms hw hb hm', ff, hk => by
    have := CompTy.remap hb ff (hk.mono fun _ h => hms.subset h).fn
    rw [call_scope_remap, ← shiftAbortEnv_remap, ← restrict_remap hg, enterValues_remap,
      enterContext_remap] at this
    refine .fn (Scope.remap_suffix hms) (CWF.remap g f hw) this ?_
    rw [← Scope.remap_shift]; exact Scope.remap_suffix hm'
  | .app hf he hv hc, ff, hk =>
    .app (CompTy.remap hf ff.1 hk) (Included.map' g he) (ValsTy.remap hv ff.2.1 hk)
      (CompsTy.remap hc ff.2.2 hk)
  | @CompTy.global _ fn refs s A Γ Δ caps m es hf hr hv hi hw, ff, hk => by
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
  | .matchE hv he hc hw, ff, hk => by
    refine .matchE (ValTy.remap hv ff.1 hk) ?_ (CasesTy.remap hc ff.2 hk) (CWF.remap g f hw)
    intro w hw
    obtain ⟨p, b, caps, hm, hmatch⟩ := he w (shape_remap g hw)
    exact ⟨p, _, caps, Cases.mem_remap hm, hmatch⟩
  | .dup hv hb, ff, hk => .dup (ValTy.remap hv ff.1 hk) (CompTy.remap hb ff.2 hk)
  | .drop hv, ff, hk => .drop (ValTy.remap hv ff hk)
  | .handler hms hw hn hc, ff, hk => by
    have := ClausesTy.remap hc ff (hk.mono fun _ h => hms.subset h)
    rw [← restrict_remap hg] at this
    exact .handler (Scope.remap_suffix hms) (VWF.remap g f hw) hn this
  | @CompTy.withE _ m r bs s A Γ Δ es b L hw hn hh hms hb, ff, hk => by
    obtain ⟨L', hL'⟩ := hg.choose L
    simp only [Comp.remap, CTy.remap]
    refine .withE L' (VWF.remap g f hw) (by rw [Bindings.names_remap]; exact hn)
      (BlockHandlersIndependent.remap hh ff.1 hk) (Scope.remap_suffix hms) ?_
    intro l hl hs
    obtain ⟨l0, rfl, hl0, hs0⟩ := hL' l hl s hs
    have := CompTy.remap (hb l0 hl0 hs0) ff.2 (hk.capScope hg l0 _)
    rw [ValueContext.remap_append_map, Scope.remap_append, capScope_remap hg, capTypes_remap hg,
      List.map_append, capRefs_remap hg] at this
    rw [Bindings.names_remap]
    exact this
  | .abortAt ha hl hv hmv, ff, hk => by
    refine .abortAt ?_ ((abort_mem_remap hg).mpr hl) (ValTy.remap hv ff hk) (Scope.remap_suffix hmv)
    rw [lookup_remap hg, ha]; rfl
  | .perform hv ho hvs hw, ff, hk => by
    have hv' := ValTy.remap hv ff.1 hk
    have hvs' := ValsTy.remap hvs ff.2 hk
    have hop := operation_closed hsig ho
    rw [VTys.remap_closed g hop.1] at hvs'
    have hw' := VWF.remap (g := g) (f := f) hw
    rw [← resumption_remap, VTy.remap_closed g hop.2] at hw'
    simp only [CTy.remap, VTy.remap_closed g hop.2, Comp.remap]
    simp only [VTy.remap] at hv'
    exact .perform hv' (by rw [hk _ (cap_ref_mem hv)]; exact ho) hvs' hw'
  | .frame _ _ _ _ _ _, ff, _ => ff.elim
  | .sub hc hs hw hmm hm', ff, hk =>
    .sub (CompTy.remap hc ff hk) (SubC.remap g hs) (CWF.remap g f hw) (Scope.remap_suffix hmm)
      (Scope.remap_suffix hm')
  | .effects hc he, ff, hk => .effects (CompTy.remap hc ff hk) (Included.map' g he)
  | .plain hc hp, ff, hk => .plain (CompTy.remap hc ff hk) (by rw [VTy.plain_remap]; exact hp)
  | .botGlobal hc, ff, hk => .botGlobal (CompTy.remap hc ff hk)
  | .performBot hv hvs, ff, hk => .performBot (ValTy.remap hv ff.1 hk) (ValsTy.remap hvs ff.2 hk)
  | .globalBot hf hv hl ht hb, ff, hk => by
    have hv' := ValsTy.remap hv ff hk
    rw [VTys.remap_eq_map] at hv'
    refine .globalBot hf hv' (by rw [List.length_map]; exact hl) ?_ (List.mem_map.mpr ⟨_, hb, rfl⟩)
    intro t ht'
    obtain ⟨t0, ht0, rfl⟩ := List.mem_map.mp ht'
    rcases ht t0 ht0 with rfl | ⟨c, rfl⟩
    · exact .inl rfl
    · exact .inr ⟨g c, rfl⟩
theorem CompsTy.remap : CompsTy sig s A Γ Δ cs rs m → Comps.FrameFree cs → CapOK g s →
    CompsTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (Comps.remap g f cs) (CTys.remap g rs) (Scope.remap g f m)
  | .nil, _, _ => .nil
  | .cons hc hs hm, ff, hk => by
    have := CompTy.remap hc ff.1 hk
    rw [← CTy.effects_remap] at this
    exact .cons this (CompsTy.remap hs ff.2 hk) (Scope.remap_suffix hm)
theorem FieldsTy.remap : FieldsTy sig s A Γ Δ es fs ts m → Fields.FrameFree fs → CapOK g s →
    FieldsTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (es.map g) (Fields.remap g f fs) (TypeFields.remap g ts)
      (Scope.remap g f m)
  | .nil, _, _ => .nil
  | .cons hc hs hm, ff, hk =>
    .cons (CompTy.remap hc ff.1 hk) (FieldsTy.remap hs ff.2 hk) (Scope.remap_suffix hm)
theorem CasesTy.remap : CasesTy sig s A Γ Δ es t mv bs r m → Cases.FrameFree bs → CapOK g s →
    CasesTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (es.map g) (t.remap g) (Scope.remap g f mv)
      (Cases.remap g f bs) (r.remap g) (Scope.remap g f m)
  | .nil, _, _ => .nil
  | .cons hp hb hs hm, ff, hk => by
    have := CompTy.remap hb ff.1 hk
    rw [ValueContext.remap_append_map, ← patternBindings_remap] at this
    exact .cons hp this (CasesTy.remap hs ff.2 hk) (Scope.remap_suffix hm)
theorem ClausesTy.remap : ClausesTy sig s A Γ Δ es r cs caps → Clauses.FrameFree cs → CapOK g s →
    ClausesTy sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (es.map g) (r.remap g) (Clauses.remap g f cs) caps
  | .mk L loc declared sound complete hloc bodies keys, ff, hk => by
    obtain ⟨L', hL'⟩ := hg.choose L
    refine .mk L' (fun cap op => Scope.remap g f (loc cap op)) declared ?_ ?_
      (fun cap op => Scope.remap_suffix (hloc cap op)) ?_ (by rw [Clauses.keys_remap]; exact keys)
    · intro cap op ts b hm
      obtain ⟨ts0, b0, hm0, rfl, rfl⟩ := Clauses.mem_remap hm
      obtain ⟨hc, o, ho, rfl⟩ := sound _ _ _ _ hm0
      exact ⟨hc, o, ho, VTys.remap_closed g (operation_closed hsig ho).1⟩
    · intro cap hc op o ho
      obtain ⟨b, hb⟩ := complete cap hc op o ho
      have := Clauses.mem_remap_of (g := g) (f := f) hb
      rw [VTys.remap_closed g (operation_closed hsig ho).1] at this
      exact ⟨_, this⟩
    · intro cap op o b hc ho hm l hl hs
      obtain ⟨ts0, b0, hm0, hts, rfl⟩ := Clauses.mem_remap hm
      obtain ⟨_, o', ho', rfl⟩ := sound _ _ _ _ hm0
      have := operation_unique hsig ho ho'
      subst this
      obtain ⟨l0, rfl, hl0, hs0⟩ := hL' l hl s hs
      have := CompTy.remap (bodies cap op o b0 hc ho hm0 l0 hl0 hs0)
        ((Comp.frameFree_labelAbort b0 l0).mpr (Clauses.frameFree_mem ff hm0)) (hk.abort l0)
      rw [Comp.remap_labelAbort, ValueContext.remap_append_map, ← VTys.remap_eq_map,
        VTys.remap_closed g (operation_closed hsig ho).1] at this
      simp only [CTy.remap, VTy.remap_closed g (operation_closed hsig ho).2] at this
      exact this
theorem BlockHandlersIndependent.remap : BlockHandlersIndependent sig s A Γ Δ es r m bs →
    Bindings.FrameFree bs → CapOK g s →
    BlockHandlersIndependent sig (Scope.remap g f s) (AbortEnv.remap g f A) (ValueContext.remap g f Γ)
      (ComputationContext.remap g f Δ) (es.map g) (r.remap g) (Scope.remap g f m) (Bindings.remap g f bs)
  | .nil, _, _ => .nil
  | .cons hh hm hb, ff, hk =>
    .cons (CompTy.remap hh ff.1 hk) (Scope.remap_suffix hm) (BlockHandlersIndependent.remap hb ff.2 hk)
end
end

end Lumo.Soundness.Unified
