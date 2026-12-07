import Lumo.Soundness.UnifiedValues
import Lumo.Soundness.UnifiedSwap

set_option linter.unusedSimpArgs false

/-! Preservation for the unified calculus, one reduction rule at a time. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- Arguments widen to the parameter types at locality `k`. -/
theorem ValsTy.widen (h : ValsTy sig s A Γ Δ vs ts' m) (hs : SubVs ts' ts) (hw : VWFs k [] ts)
    (hm : m <:+ k) (hk : k <:+ s) : ∃ m', ValsTy sig s A Γ Δ vs ts m' ∧ m' <:+ k := by
  induction vs generalizing ts' ts m with
  | nil => cases h; cases hs; exact ⟨_, .nil, List.nil_suffix⟩
  | cons v vs ih =>
    cases h with
    | cons hv hvs hm0 => cases hs with
      | cons ha has => cases hw with
        | cons hw1 hws =>
          obtain ⟨m', h1, h2⟩ := ih hvs has hws (hm0.trans hm)
          exact ⟨k, .cons (.sub hv ha hw1 hm hk) h1 h2, List.suffix_refl _⟩

theorem CompsTy.locality (h : CompsTy sig s A Γ Δ cs rs m) : m <:+ s := by
  cases h with
  | nil => exact List.nil_suffix
  | cons hc _ _ => exact hc.locality

theorem CompsTy.widen (h : CompsTy sig s A Γ Δ cs rs' m) (hs : SubCs rs' rs) (hw : CWFs k [] rs)
    (hm : m <:+ k) (hk : k <:+ s) : ∃ m', CompsTy sig s A Γ Δ cs rs m' ∧ m' <:+ k := by
  induction cs generalizing rs' rs m with
  | nil => cases h; cases hs; exact ⟨_, .nil, List.nil_suffix⟩
  | cons c cs ih =>
    cases h with
    | cons hc hcs hm0 => cases hs with
      | cons ha has => cases hw with
        | cons hw1 hws =>
          obtain ⟨m', h1, h2⟩ := ih hcs has hws (hm0.trans hm)
          exact ⟨k, .cons (.effects (.sub hc ha hw1 hm hk) (subC_effects ha)) h1 h2, List.suffix_refl _⟩

theorem CasesTy.mem (h : CasesTy sig s A Γ Δ es t mv bs r m) (hm : (pat, b) ∈ bs) :
    ∃ mb, CompTy sig s A ((patternBindings pat t).map (·, mv) ++ Γ) Δ es b r mb ∧ mb <:+ m := by
  induction bs generalizing m with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hp hb hs hm' =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact ⟨_, hb, List.suffix_refl _⟩
      · obtain ⟨mb, h1, h2⟩ := ih hs hm; exact ⟨mb, h1, h2.trans hm'⟩

theorem Cases.frameFree_mem {bs : List (Pat × Comp)} (h : Cases.FrameFree bs) (hm : (pat, b) ∈ bs) :
    Unified.FrameFree b := by
  induction bs with
  | nil => cases hm
  | cons x xs ih =>
    obtain ⟨p0, b0⟩ := x
    rcases List.mem_cons.mp hm with he | hm
    · cases he; exact h.1
    · exact ih h.2 hm

theorem FieldsTy.mem (h : FieldsTy sig s A Γ Δ es fs ts m) (hm : (tag, c) ∈ fs) :
    ∃ r m', (tag, r) ∈ ts ∧ CompTy sig s A Γ Δ es c r m' ∧ m' <:+ m := by
  induction fs generalizing ts m with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hc hs hm' =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact ⟨_, _, List.mem_cons_self, hc, List.suffix_refl _⟩
      · obtain ⟨r, m'', hr, ht, h2⟩ := ih hs hm
        exact ⟨r, m'', List.mem_cons_of_mem _ hr, ht, h2.trans hm'⟩

theorem SubFields.mem (h : SubFields ts us) (hm : (tag, r) ∈ ts) : ∃ r', (tag, r') ∈ us ∧ SubC r r' := by
  induction ts generalizing us with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons ha hs =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact ⟨_, List.mem_cons_self, ha⟩
      · obtain ⟨r', hr, hs'⟩ := ih hs hm
        exact ⟨r', List.mem_cons_of_mem _ hr, hs'⟩

theorem SubFields.fst (h : SubFields ts us) : ts.map Prod.fst = us.map Prod.fst := by
  induction ts generalizing us with
  | nil => cases h; rfl
  | cons x xs ih => cases h with | cons _ hs => simp [ih hs]

/- A function literal was formed at a locality inside the judged one. -/
theorem fn_inv (h : CompTy sig s A Γ Δ es (.fn es0 ts rs b) (.fn fs ts' rs' r) m) :
    ∃ q mf m', Included es0 fs ∧ SubVs ts' ts ∧ SubCs rs' rs ∧ SubC q r ∧ mf <:+ m ∧ mf <:+ s ∧
      CWF mf [] (.fn es0 ts rs q) ∧
      CompTy sig (Resource.call 0 :: Scope.shift mf) (shiftAbortEnv (AbortEnv.restrict A mf))
        (enterValues mf ts Γ) (enterContext mf rs Δ) es0 b q m' ∧ m' <:+ Scope.shift mf := by
  obtain ⟨q0, mq, ⟨q, m', rfl, hms, hw, hb, hm'⟩, hwd⟩ := expose h
  obtain ⟨_, _, _, _, he, h1, h2, h3, h4⟩ := subC_shape hwd.sub
  cases he
  exact ⟨q, mq, m', h1, h2, h3, h4, hwd.loc rfl, hms, hw, hb, hm'⟩

theorem bundle_inv (h : CompTy sig s A Γ Δ es (.bundle fs) (.bundle ts) m) (hm : (tag, c) ∈ fs)
    (ht : (tag, r) ∈ ts) : ∃ r0 m0, CompTy sig s A Γ Δ es c r0 m0 ∧ SubC r0 r ∧ m0 <:+ m := by
  obtain ⟨q0, mq, ⟨ts0, rfl, hf, hn⟩, hwd⟩ := expose h
  obtain ⟨r0, m0, hr0, hc, hm0⟩ := hf.mem hm
  have hn0 : (ts0.map Prod.fst).Nodup := by rw [← fields_labels hf]; exact hn
  obtain ⟨gs, he, hsf⟩ := subC_shape hwd.sub
  cases he
  obtain ⟨r', hr', hs'⟩ := hsf.mem hr0
  have hn' : (ts.map Prod.fst).Nodup := by rw [← hsf.fst]; exact hn0
  have := Core.pair_unique hn' hr' ht
  subst this
  exact ⟨r0, m0, hc, hs', hm0.trans (hwd.loc rfl)⟩

/-! Relocations for the reduction rules. -/

/- Beta: the call scope collapses onto the caller's scope `s`, which holds the arguments, and
the function's own scope `shift n` returns to `n`. -/
noncomputable def collapseLoc (m s n : Scope) : Scope := by
  classical exact if n = .call 0 :: Scope.shift m then s else Scope.unshift n

theorem collapseLoc_shift (m s n : Scope) : collapseLoc m s (Scope.shift n) = n := by
  have hn : Scope.shift n ≠ .call 0 :: Scope.shift m :=
    fun h => call_zero_not_mem_shift n (h ▸ List.mem_cons_self)
  unfold collapseLoc; simp [hn, Scope.unshift_shift]

theorem collapseLoc_top (m s : Scope) : collapseLoc m s (.call 0 :: Scope.shift m) = s := by
  unfold collapseLoc; simp

theorem Reloc.collapse (hm : m <:+ s) : Reloc (collapseLoc m s) (.call 0 :: Scope.shift m) s where
  top := by rw [collapseLoc_top]; exact List.suffix_refl _
  mono := by
    intro m₁ m₂ h12 h2
    rcases suffix_call_split h2 with rfl | ⟨n₂, hn₂, rfl⟩
    · rw [collapseLoc_top]
      rcases suffix_call_split h12 with rfl | ⟨n₁, hn₁, rfl⟩
      · rw [collapseLoc_top]; exact List.suffix_refl _
      · rw [collapseLoc_shift]; exact hn₁.trans hm
    · obtain ⟨n₁, hn₁, rfl⟩ := Scope.suffix_shift h12
      rw [collapseLoc_shift, collapseLoc_shift]; exact hn₁
  nil := collapseLoc_shift m s []
  mem := by
    intro n hn r hr hc
    rcases suffix_call_split hn with rfl | ⟨n0, _, rfl⟩
    · rw [collapseLoc_top]
      rcases List.mem_cons.mp hr with rfl | hr
      · exact absurd rfl (hc 0)
      · exact hm.subset ((Scope.mem_shift_noncall hc).mp hr)
    · rw [collapseLoc_shift]; exact (Scope.mem_shift_noncall hc).mp hr

theorem RenOK.collapse (hwf : AbortEnv.WF s A) (hm : m <:+ s) (ts : List VTy) (rs : List CTy) :
    RenOK (collapseLoc m s) (fun i => i) (fun i => i) (.call 0 :: Scope.shift m)
      (shiftAbortEnv (AbortEnv.restrict A m)) (enterValues m ts []) (enterContext m rs [])
      s A (ts.map (·, s) ++ []) (rs.map (s, ·) ++ []) where
  reloc := Reloc.collapse hm
  abort := by
    intro l t mb hA hl
    have hlm := abort_mem_shift hl
    rw [shiftAbortEnv_lookup, AbortEnv.lookup_restrict hlm] at hA
    cases hA0 : A.lookup l with
    | none => rw [hA0] at hA; cases hA
    | some e =>
      obtain ⟨t0, mb0⟩ := e
      rw [hA0] at hA; cases hA
      obtain ⟨h1, h2⟩ := hwf.below hm hA0 hlm
      exact ⟨(Scope.shift_suffix h1).trans (List.suffix_cons _ _),
        fun h => h2 ((Scope.mem_shift_noncall (by intro k hk; cases hk)).mp h),
        mb0, rfl, .inl (by rw [collapseLoc_shift] <;> exact List.suffix_refl _)⟩
  vals := by
    intro i t n hi _
    simp only [enterValues, List.map_nil, List.append_nil, List.getElem?_map] at hi ⊢
    cases hti : ts[i]? with
    | none => simp [hti] at hi
    | some t0 =>
      simp only [hti, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
      obtain ⟨rfl, rfl⟩ := hi
      simp [hti, collapseLoc_top]
  comps := by
    intro i sc q hi _
    simp only [enterContext, List.map_nil, List.append_nil, List.getElem?_map] at hi ⊢
    cases hri : rs[i]? with
    | none => simp [hri] at hi
    | some r0 =>
      simp only [hri, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
      obtain ⟨rfl, rfl⟩ := hi
      simp [hri, collapseLoc_top]
  plain := by
    intro i t n hi _
    simp only [enterValues, List.map_nil, List.append_nil, List.getElem?_map] at hi ⊢
    cases hti : ts[i]? with
    | none => simp [hti] at hi
    | some t0 =>
      simp only [hti, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
      obtain ⟨rfl, rfl⟩ := hi
      exact ⟨s, by simp [hti]⟩

/- Perform: a clause call scope `x :: S0` is pinned to the scope `T` of the perform site. -/
noncomputable def pinLoc (S T n : Scope) : Scope := by
  classical exact if n = S then T else n

theorem pinLoc_top (S T : Scope) : pinLoc S T S = T := by unfold pinLoc; simp

theorem pinLoc_of_ne {S T n : Scope} (h : n ≠ S) : pinLoc S T n = n := by unfold pinLoc; simp [h]

theorem ne_of_suffix_tail {n S0 : Scope} {x : Resource} (h : n <:+ S0) : n ≠ x :: S0 := fun he => by
  have := h.length_le; rw [he] at this; simp at this; omega

theorem Reloc.pin (h0 : S0 <:+ T) (hmem : ∀ r ∈ x :: S0, (∀ k, r ≠ .call k) → r ∈ T) :
    Reloc (pinLoc (x :: S0) T) (x :: S0) T where
  top := by rw [pinLoc_top]; exact List.suffix_refl _
  mono := by
    intro m₁ m₂ h12 h2
    rcases List.suffix_cons_iff.mp h2 with rfl | h2
    · rw [pinLoc_top]
      rcases List.suffix_cons_iff.mp h12 with rfl | h1
      · rw [pinLoc_top]; exact List.suffix_refl _
      · rw [pinLoc_of_ne (ne_of_suffix_tail h1)]; exact h1.trans h0
    · rw [pinLoc_of_ne (ne_of_suffix_tail h2), pinLoc_of_ne (ne_of_suffix_tail (h12.trans h2))]
      exact h12
  nil := pinLoc_of_ne (ne_of_suffix_tail List.nil_suffix)
  mem := by
    intro n hn r hr hc
    rcases List.suffix_cons_iff.mp hn with rfl | hn
    · rw [pinLoc_top]; exact hmem r hr hc
    · rw [pinLoc_of_ne (ne_of_suffix_tail hn)]; exact hr

theorem RenOK.pin (hsc : sc <:+ s) (hsT : s <:+ T) (hlT : Resource.abort l ∈ T)
    (hls : Resource.abort l ∉ s) (hwf : AbortEnv.WF s A) (hBl : B.lookup l = some (r0, mq))
    (hscq : sc <:+ mq ∨ r0.plain = true) (hBk : ∀ k, Resource.abort k ∈ s → B.lookup k = A.lookup k) (ts : List VTy) :
    RenOK (pinLoc (.abort l :: sc) T) (fun i => i) (fun i => i) (.abort l :: sc)
      ((l, (r0, sc)) :: AbortEnv.restrict A sc) (ts.map (·, .abort l :: sc) ++ []) []
      T B (ts.map (·, T) ++ []) [] where
  reloc := Reloc.pin (hsc.trans hsT) (by
    intro r hr _
    rcases List.mem_cons.mp hr with rfl | hr
    · exact hlT
    · exact hsT.subset (hsc.subset hr))
  abort := by
    intro k t mb hA hk
    by_cases hkl : k = l
    · subst hkl
      rw [AbortEnv.lookup_cons_self] at hA; cases hA
      exact ⟨List.suffix_cons _ _, fun h => hls (hsc.subset h), mq, hBl,
        by rw [pinLoc_of_ne (ne_of_suffix_tail (List.suffix_refl _))] <;> exact hscq⟩
    · rw [AbortEnv.lookup_cons_ne _ _ hkl] at hA
      have hk' : Resource.abort k ∈ sc := by
        rcases List.mem_cons.mp hk with he | hk
        · cases he; exact absurd rfl hkl
        · exact hk
      rw [AbortEnv.lookup_restrict hk'] at hA
      obtain ⟨h1, h2⟩ := hwf.below hsc hA hk'
      exact ⟨h1.trans (List.suffix_cons _ _), h2, mb, by rw [hBk k (hsc.subset hk'), hA],
        .inl (by rw [pinLoc_of_ne (ne_of_suffix_tail h1)] <;> exact List.suffix_refl _)⟩
  vals := by
    intro i t n hi _
    simp only [List.append_nil, List.getElem?_map] at hi ⊢
    cases hti : ts[i]? with
    | none => simp [hti] at hi
    | some t0 =>
      simp only [hti, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
      obtain ⟨rfl, rfl⟩ := hi
      simp [hti, pinLoc_top]
  comps := by intro i sc q hi; simp at hi
  plain := by
    intro i t n hi _
    simp only [List.append_nil, List.getElem?_map] at hi ⊢
    cases hti : ts[i]? with
    | none => simp [hti] at hi
    | some t0 =>
      simp only [hti, Option.map_some, Option.some.injEq, Prod.mk.injEq] at hi
      obtain ⟨rfl, rfl⟩ := hi
      exact ⟨T, by simp [hti]⟩

/- Global: a declaration, typed over its parameter capabilities, moves to the locality `m`
of the capabilities it is called with. -/
noncomputable def constLoc (m n : Scope) : Scope := by
  classical exact if n = [] then [] else m

theorem constLoc_suffix (m n : Scope) : constLoc m n <:+ m := by
  unfold constLoc; split
  · exact List.nil_suffix
  · exact List.suffix_refl _

theorem Reloc.const (hm : m <:+ s') (hmem : ∀ r ∈ S, (∀ k, r ≠ .call k) → r ∈ m) :
    Reloc (constLoc m) S s' where
  top := (constLoc_suffix m S).trans hm
  mono := by
    intro m₁ m₂ h12 _
    unfold constLoc
    by_cases h1 : m₁ = []
    · simp only [h1, ↓reduceIte]; exact List.nil_suffix
    · have h2 : m₂ ≠ [] := by rintro rfl; exact h1 (List.suffix_nil.mp h12)
      simp only [h1, h2, ↓reduceIte]; exact List.suffix_refl _
  nil := by unfold constLoc; simp
  mem := by
    intro n hn r hr hc
    have hne : n ≠ [] := by rintro rfl; cases hr
    unfold constLoc; simp only [hne, ↓reduceIte]
    exact hmem r (hn.subset hr) hc

theorem RenOK.const (hm : m <:+ s') (hmem : ∀ r ∈ S, (∀ k, r ≠ .call k) → r ∈ m) :
    RenOK (constLoc m) (fun i => i) (fun i => i) S [] [] [] s' A' [] [] where
  reloc := Reloc.const hm hmem
  abort := by intro l t mb h; simp at h
  vals := by intro i t n h; simp at h
  comps := by intro i sc q h; simp at h
  plain := by intro i t n h; simp at h

theorem refs_mem_locality {refs : EffectSet} (h : ValsTy sig s A Γ Δ vs (refs.map VTy.cap) m) :
    ∀ ref ∈ refs, Resource.capability ref ∈ m := by
  induction refs generalizing vs m with
  | nil => intro _ h; cases h
  | cons r refs ih =>
    cases h with
    | cons hv hs hm =>
      intro ref href
      rcases List.mem_cons.mp href with rfl | href
      · cases hv.regular with | cap hc => exact hc
      · exact hm.subset (ih hs ref href)

theorem valueArgs_frameFree (h : Vals.FrameFree vs) : ∀ i, (valueArgs vs i).FrameFree := by
  intro i; unfold valueArgs
  cases hv : vs[i]? with
  | none => trivial
  | some v => exact Vals.frameFree_get h i v hv

theorem compArgs_frameFree (h : Comps.FrameFree cs) : ∀ i, Unified.FrameFree (compArgs cs i) := by
  intro i; unfold compArgs
  cases hc : cs[i]? with
  | none => trivial
  | some c => exact Comps.frameFree_get h i c hc

theorem instantiate_frameFree (hb : Unified.FrameFree b) (hv : Vals.FrameFree vs) (hc : Comps.FrameFree cs) :
    Unified.FrameFree (instantiate b vs cs) :=
  (Comp.frameFree_subst b _ _ (valueArgs_frameFree hv) (compArgs_frameFree hc)).mpr hb

theorem capValues_refs (hc : CapValues caps refs) : ∀ {refs' m}, ValsTy sig s A Γ Δ caps (refs'.map VTy.cap) m →
    refs' = refs := by
  induction hc with
  | nil => intro refs' m h; cases refs' <;> simp_all; cases h
  | cons _ ih =>
    intro refs' m h
    cases refs' with
    | nil => cases h
    | cons r refs' =>
      cases h with
      | cons hv hs _ =>
        obtain ⟨rfl, _⟩ := val_cap_ref hv _ _ _ r rfl rfl
        rw [ih hs]

set_option linter.unusedSectionVars false in
section
variable {p : Program} (hp : p.WellTyped)
include hp

theorem preserve_letReturn (h : CompTy p.signature s A [] [] es (.letE (.ret v) b) r m)
    (hok : RuntimeOK (.letE (.ret v) b)) (hinv : RunInv s A es) :
    CompTy p.signature s A [] [] es (instantiate b [v] []) r m := by
  obtain ⟨q, mq, ⟨t, m₁, hc, hb⟩, hw⟩ := expose h
  exact hw.cast (CompTy.instantiate_vals hinv.wf hc.locality (ts := [t]) hb hok.2
    (.cons (ret_inv hc) .nil List.nil_suffix) (List.suffix_refl _) ⟨hok.1, trivial⟩)

theorem preserve_dup (h : CompTy p.signature s A [] [] es (.dup v b) r m)
    (hok : RuntimeOK (.dup v b)) (hinv : RunInv s A es) :
    CompTy p.signature s A [] [] es (instantiate b [v] []) r m := by
  obtain ⟨q, mq, ⟨t, mv, hv, hb⟩, hw⟩ := expose h
  exact hw.cast (CompTy.instantiate_vals hinv.wf hv.locality (ts := [t]) hb hok.2
    (.cons hv .nil List.nil_suffix) (List.suffix_refl _) ⟨hok.1, trivial⟩)

theorem preserve_drop (h : CompTy p.signature s A [] [] es (.drop v) r m) :
    CompTy p.signature s A [] [] es (.ret (.tuple [])) r m := by
  obtain ⟨q, mq, ⟨t, mv, rfl, rfl, _⟩, hw⟩ := expose h
  exact hw.cast (.ret (.tuple .nil))

/- Forcing runs the body where the thunk captured it, inside the current scope. -/
theorem preserve_forceThunk (h : CompTy p.signature s A [] [] es (.force (.thunk c)) r m)
    (hok : RuntimeOK (.force (.thunk c))) (hinv : RunInv s A es) :
    CompTy p.signature s A [] [] es c r m := by
  obtain ⟨q, mq, hv, hw⟩ := expose h
  obtain ⟨q', mc, m', hmc, hmcs, hsub, _, hb⟩ := thunk_inv hv c q rfl (SubC.refl : SubC q q)
  have hb' := CompTy.extend hb hok hmcs (AbortEnv.keeps_of_restrict hinv.wf hmcs)
  have hwq : CWF mq [] q := by cases hv.regular with | thunk h => exact h
  refine hw.cast (.sub (.effects hb' ?_) hsub hwq (hb.locality.trans hmc) hv.locality)
  intro x hx
  obtain ⟨y, hy, he⟩ := List.mem_filterMap.mp hx
  cases y with
  | capability c0 => cases he; exact (hinv.1 _).mpr (hmcs.subset hy)
  | abort _ => cases he
  | call _ => cases he

theorem preserve_forceValue (h : CompTy p.signature s A [] [] es (.force v) r m) (he : ValueEval v w) :
    CompTy p.signature s A [] [] es (.force w) r m := by
  obtain ⟨q, mq, hv, hw⟩ := expose h
  exact hw.cast (.force (valueEval_preservation hv he))

theorem preserve_matchValue (h : CompTy p.signature s A [] [] es (.matchE v bs) r m) (he : ValueEval v w) :
    CompTy p.signature s A [] [] es (.matchE w bs) r m := by
  obtain ⟨q, mq, ⟨t, mv, hv, hx, hc, hwr⟩, hw⟩ := expose h
  exact hw.cast (.matchE (valueEval_preservation hv he) hx hc hwr)

theorem preserve_performValue (h : CompTy p.signature s A [] [] es (.perform v op vs) r m)
    (he : ValueEval v w) : CompTy p.signature s A [] [] es (.perform w op vs) r m := by
  obtain ⟨q, mq, ⟨ref, o, mv, rfl, hv, ho, hvs, hwr⟩ | ⟨_, _, _, _, _, hbv, _⟩, hw⟩ := expose h
  · exact hw.cast (.perform (valueEval_preservation hv he) ho hvs hwr)
  · exact (closed_bot_v_absurd hbv).elim

theorem preserve_globalValues (h : CompTy p.signature s A [] [] es (.global n caps) r m)
    (he : ValuesEval caps caps') : CompTy p.signature s A [] [] es (.global n caps') r m := by
  obtain ⟨q, mq, ⟨f, refs, rfl, rfl, hf, hr, hv, hi, hwf⟩ | ⟨_, _, _, _, _, _, _, hbv, _, _, hbm⟩, hw⟩ := expose h
  · exact hw.cast (.global hf hr (valuesEval_preservation hv he) hi hwf)
  · exact (closed_vals_bot_v_absurd hbv hbm).elim

/- Captures live in the scrutinee's locality, as the case body's bindings do. -/
theorem preserve_matchCase (h : CompTy p.signature s A [] [] es (.matchE v bs) r m)
    (hok : RuntimeOK (.matchE v bs)) (hinv : RunInv s A es) (he : ValueEval v w) (hm : (pat, b) ∈ bs)
    (hmatch : Matches pat w captures) :
    CompTy p.signature s A [] [] es (instantiate b captures []) r m := by
  obtain ⟨q, mq, ⟨t, mv, hv, hx, hc, hwr⟩, hw⟩ := expose h
  have hw' := valueEval_preservation hv he
  obtain ⟨mb, hb, hmb⟩ := hc.mem hm
  obtain ⟨mc, hcaps, hmc⟩ := matches_typed hmatch hw'
  have hbody := CompTy.instantiate_vals hinv.wf hv.locality hb (Cases.frameFree_mem hok.2 hm) hcaps hmc
    (matches_frameFree hmatch (valueEval_frameFree he hok.1))
  exact hw.cast (.sub hbody .refl hwr hmb (CompTy.matchE hv hx hc hwr).locality)

theorem preserve_bundleApp (h : CompTy p.signature s A [] [] es (.bundleApp (.bundle fs) tag) r m)
    (hm : (tag, c) ∈ fs) : CompTy p.signature s A [] [] es c r m := by
  obtain ⟨q, mq, ⟨ts, hc, ht⟩, hw⟩ := expose h
  obtain ⟨r0, m0, hc0, hsub, hm0⟩ := bundle_inv hc hm ht
  have hwq : CWF mq [] q := by
    cases CompTy.regular hp.1 hc with | bundle hf _ => exact hf.mem ht
  exact hw.cast (.sub hc0 hsub hwq hm0 hc.locality)

/- Beta: the body moves from its call scope to the caller's scope, then takes the arguments. -/
theorem preserve_beta (h : CompTy p.signature s A [] [] es (.app (.fn es0 ts rs b) vs cs) r m)
    (hok : RuntimeOK (.app (.fn es0 ts rs b) vs cs)) (hinv : RunInv s A es) :
    CompTy p.signature s A [] [] es (instantiate b vs cs) r m := by
  obtain ⟨q, mq, ⟨fs, ts', rs', mv, mc, hf, hfs, hvs, hcs⟩, hw⟩ := expose h
  obtain ⟨q0, mf, m', hes, hts, hrs, hq, hmf, hmfs, hwf, hb, hm'⟩ := fn_inv hf
  have hb' := CompTy.ren hb hok.1 (RenOK.collapse hinv.wf hmfs ts rs)
  rw [Comp.rename_id] at hb'
  obtain ⟨m0, hm0, rfl⟩ := Scope.suffix_shift hm'
  rw [collapseLoc_shift] at hb'
  obtain ⟨hwts, hwrs⟩ : VWFs s [] ts ∧ CWFs s [] rs := by
    cases hwf with
    | fn _ hv hc _ => exact ⟨VWFs.caps (fun _ h => hmfs.subset h) hv, CWFs.caps (fun _ h => hmfs.subset h) hc⟩
  obtain ⟨mv', hvs', hmv'⟩ := hvs.widen hts hwts hvs.locality (List.suffix_refl _)
  obtain ⟨mc', hcs', _⟩ := hcs.widen hrs hwrs hcs.locality (List.suffix_refl _)
  have hbody := CompTy.instantiate hinv.wf (List.suffix_refl _) hb' hok.1 hvs' hmv' hok.2.1 hcs' hok.2.2
  have hwq : CWF mq [] q := by cases CompTy.regular hp.1 hf with | fn _ _ _ h => exact h
  exact hw.cast (.sub (.effects hbody (fun x hx => hfs x (hes x hx))) hq hwq (hm0.trans hmf) hf.locality)

/- The returned value fits the block's locality, outside the frame. -/
theorem preserve_withReturn (h : CompTy p.signature s A [] [] es (.frame l ns cs (.body (.ret v))) r m) :
    CompTy p.signature s A [] [] es (.ret v) r m := by
  obtain ⟨q, mq, ⟨r0, rfl, hf, hwr, _, _, hms, hb⟩, hw⟩ := expose h
  cases hb with | body hb =>
  have hv := ValTy.transport (ret_inv hb) s A hms fun n hn =>
    (AbortEnv.restrict_cons_fresh A fun h => hf (labels_of_suffix (hn.trans hms) h)).symm
  exact hw.cast (.ret hv)

theorem preserve_abort {e : Context} (h : CompTy p.signature s A [] [] es (.frame l ns cs (Spot.fill sp (e.plug (.abortAt l v)))) r m) :
    CompTy p.signature s A [] [] es (.ret v) r m := by
  obtain ⟨q, mq, ⟨r0, rfl, hf, hwr, _, _, hms, hb⟩, hw⟩ := expose h
  obtain ⟨_, _, hb, -⟩ := spot_focus sp hb
  obtain ⟨B, fs, q', mq', hc, _, _, hres, _, _, _, _⟩ := focus_typing hb (e := e)
  obtain ⟨_, _, ⟨r', mb, mv, rfl, rfl, hlk, _, hv, hmv⟩, _⟩ := expose hc
  have hlF : Resource.abort l ∈ (Resource.abort l :: (capScope l ns ++ s)) := List.mem_cons_self
  rw [lookup_of_restricts hres hlF, AbortEnv.lookup_cons_self] at hlk
  cases hlk
  have hv' := ValTy.transport hv s A (hmv.trans hms) fun n hn => by
    rw [hres n ((hn.trans (hmv.trans hms)).trans (frame_scope_suffix s l ns))]
    exact (AbortEnv.restrict_cons_fresh A fun h => hf (labels_of_suffix (hn.trans (hmv.trans hms)) h)).symm
  exact hw.cast (.sub (.ret hv') .refl (.ret hwr) hmv hms)

/- Perform: the installed clause runs at the perform site. Its call scope is pinned there,
so its parameters take the arguments where they are; its result fits the capability's
locality, which lies inside the frame. -/
theorem preserve_perform {e : Context}
    (h : CompTy p.signature s A [] [] es (.frame l ns cs (Spot.fill sp (e.plug (.perform (.cap l a cap) op vs)))) r m)
    (hok : RuntimeOK (.frame l ns cs (Spot.fill sp (e.plug (.perform (.cap l a cap) op vs))))) (he : Active e)
    (hm : Clause.mk a op ts b ∈ cs) (hinv : RunInv s A es) :
    CompTy p.signature s A [] [] es (.frame l ns cs (Spot.fill sp (e.plug (instantiate b vs [])))) r m := by
  obtain ⟨q, mq, ⟨r0, rfl, hf, hwr, hn, hcs, hms, hb⟩, hw⟩ := expose h
  obtain ⟨_, _, hb, replaceSpot⟩ := spot_focus sp hb
  obtain ⟨hpok, _⟩ := context_runtimeOK_inv he (by intro _ _ h; cases h) (Spot.runtimeOK_fill sp hok.2).1
  obtain ⟨B, fs, q', mq', hc, hgrow, hfe, hres, hcap, _, hinvB, replace⟩ := focus_typing hb (e := e)
  have hinvT := hinvB (hinv.frame hf hwr hms ns)
  obtain ⟨_, mh, ⟨ref, o, mv, rfl, hv, ho, hvs, _⟩ | ⟨_, _, _, _, _, hbv, _⟩, hwd⟩ := expose hc
  rotate_left
  · exact (closed_bot_v_absurd hbv).elim
  obtain ⟨rfl, hrm⟩ := val_cap_ref hv l a cap ref rfl rfl
  have hrF : Resource.capability (.local l a cap) ∈ Resource.abort l :: (capScope l ns ++ s) :=
    hcap l a cap (abort_mem_labels List.mem_cons_self) hrm
  have hn0 : (ns.map Prod.fst).Nodup := by
    have := hn; rw [List.map_append] at this; exact (List.nodup_append.mp this).1
  have hlab : ∀ {x : Scope}, Resource.capability (.local l a cap) ∈ x → l ∈ Scope.labels x :=
    fun h => List.mem_flatMap.mpr ⟨_, h, by simp [Resource.labels, Effects.CapRef.labels]⟩
  have hname : (a, cap) ∈ ns := by
    rcases List.mem_cons.mp hrF with hrF | hrF
    · cases hrF
    · rcases List.mem_append.mp hrF with hrF | hrF
      · exact (capScope_mem hrF).2
      · exact absurd (hlab hrF) hf
  have hsT : s <:+ (e.scope (.abort l :: (capScope l ns ++ s))) := (frame_scope_suffix s l ns).trans hgrow
  have hcm : Resource.capability (.local l a cap) ∈ mh := by cases hv.regular with | cap h => exact h
  cases hcs with
  | intro sc loc complete sound hsc hfr hfit hms' hloc bodies keys =>
    obtain ⟨cap', o', hn', ho', rfl⟩ := sound a op ts b hm
    have := Core.pair_unique hn0 hn' hname
    subst this
    have := operation_unique hp.1 ho' ho
    subst this
    have hbody := bodies a cap' op o' b hname ho hm
    have hff := Clauses.frameFree_mem hok.1 hm
    have hsT' : capScope l ns ++ s <:+ e.scope (.abort l :: (capScope l ns ++ s)) :=
      (List.suffix_cons _ _).trans hgrow
    have hren := CompTy.ren hbody hff (RenOK.pin (hsc a op) hsT'
      (hgrow.subset List.mem_cons_self) (fun hl => by
        rcases List.mem_append.mp hl with hl | hl
        · exact capScope_no_abort l l ns hl
        · exact hf (abort_mem_labels hl)) (hinv.wf.front (capScope_no_abort l · ns))
      (by rw [lookup_of_restricts hres List.mem_cons_self, AbortEnv.lookup_cons_self]) (hfit a op)
      (fun k hk => by
        have hk' : Resource.abort k ∈ s := by
          rcases List.mem_append.mp hk with hk | hk
          · exact absurd hk (capScope_no_abort l k ns)
          · exact hk
        rw [lookup_of_restricts hres ((frame_scope_suffix s l ns).subset hk'), frame_lookup hf hk'])
      o'.params)
    rw [Comp.rename_id, pinLoc_of_ne (ne_of_suffix_tail (hloc a op))] at hren
    have hinst := CompTy.instantiate_vals hinvT.wf (List.suffix_refl _) hren hff hvs hvs.locality hpok.2
    have hwo : CWF mh [] (.ret o'.result) := .ret (VWF.suffix List.nil_suffix (operation_closed hp.1 ho).2)
    /- The clause's scope lies in the block's chain below the capability's own slot, so
    inside the capability value's locality. -/
    have hscmh : sc a op <:+ mh := by
      rcases List.suffix_or_suffix_of_suffix ((hsc a op).trans hsT') hv.locality with h | h
      · exact h
      · exact absurd (h.subset hcm) (hfr a cap' op hname)
    have hd := hwd.cast (.sub (.effects hinst hfe) .refl hwo ((hloc a op).trans hscmh) hv.locality)
    exact hw.cast (.frame hf hwr (by rw [Spot.names_fill sp _ (e.plug (.perform (.cap l a cap') op vs))]; exact hn)
      (.intro sc loc complete sound hsc hfr hfit hms' hloc bodies keys) hms
      (replaceSpot _ (replace _ hd)))

theorem preserve_global (h : CompTy p.signature s A [] [] es (.global d.name caps) r m)
    (hd : d ∈ p.declarations) (hr : References d.capabilities refs) (hc : CapValues caps refs) :
    CompTy p.signature s A [] [] es (d.toFn refs) r m := by
  obtain ⟨q, mq, ⟨f, refs', hname, rfl, hf, _, hv, _, hwq⟩ | ⟨_, _, _, _, _, _, _, hbv, _, _, hbm⟩, hw⟩ := expose h
  rotate_left
  · exact (closed_vals_bot_v_absurd hbv hbm).elim
  have hfd : f = d.toFunctionSig := by
    have hm : d.toFunctionSig ∈ p.signature.functions := List.mem_map_of_mem hd
    exact Core.named_unique FunctionSig.name hp.1.2.1 hf hm hname.symm
  subst hfd
  have := capValues_refs hc hv
  subst this
  obtain ⟨ff, ht⟩ := hp.2 d hd
  have hcap : CapOK (specializeRef refs') (refScope (parameterRefs d.capabilities)) := by
    intro c hc
    obtain ⟨i, c0, he, hi0⟩ := parameterRefs_mem hc
    cases he
    have hl : (refs'.map Effects.CapRef.cap)[i]? = some c0 := by unfold References at hr; rw [hr]; exact hi0
    rw [List.getElem?_map] at hl
    cases hri : refs'[i]? with
    | none => rw [hri] at hl; cases hl
    | some ri => rw [hri] at hl; cases hl; simp [specializeRef, hri, Effects.CapRef.cap]
  have hrem := CompTy.remap (spec_remapOK refs') hp.1 (hp.formed.stable _) ht ff hcap
  simp only [AbortEnv.remap, ValueContext.remap, ComputationContext.remap, List.map_nil] at hrem
  have hmem : ∀ x ∈ Scope.remap (specializeRef refs') (fun k => k) (refScope (parameterRefs d.capabilities)),
      (∀ k, x ≠ .call k) → x ∈ mq := by
    intro x hx _
    obtain ⟨y, hy, rfl⟩ := List.mem_map.mp hx
    obtain ⟨i, c0, rfl, hi0⟩ := parameterRefs_mem hy
    have hlen : i < refs'.length := by
      have : refs'.length = d.capabilities.length := by unfold References at hr; rw [← hr, List.length_map]
      rw [this]; exact (List.getElem?_eq_some_iff.mp hi0).1
    simp only [Resource.remap, specializeRef, List.getElem?_eq_getElem hlen, Option.getD_some]
    exact refs_mem_locality hv _ (List.getElem_mem hlen)
  have hren := CompTy.ren hrem ((Comp.frameFree_remap _ _ _).mpr ff) (RenOK.const (A' := A) hv.locality hmem)
  rw [Comp.rename_id] at hren
  rw [FunctionSig.type_eq] at hw hwq
  unfold Decl.toFn
  rw [Comp.specialize_eq]
  exact hw.cast (.sub (.effects hren (fun _ h => by simp at h)) .refl hwq (constLoc_suffix _ _) hv.locality)
end

end Lumo.Soundness.Unified
