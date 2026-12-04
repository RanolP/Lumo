import Lumo.Soundness.UnifiedValues
import Lumo.Soundness.UnifiedSwap

set_option linter.unusedSimpArgs false

/-! Preservation for the unified calculus, one reduction rule at a time. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem ValsTy.sub (h : ValsTy sig s A Γ Δ vs ts') (hs : SubVs ts' ts) (hw : VWFs s [] ts) :
    ValsTy sig s A Γ Δ vs ts := by
  induction vs generalizing ts' ts with
  | nil => cases h; cases hs; exact .nil
  | cons v vs ih =>
    cases h with
    | cons hv hvs => cases hs with
      | cons ha has => cases hw with
        | cons hw1 hws => exact .cons (.sub hv ha hw1) (ih hvs has hws)

theorem CompsTy.sub (h : CompsTy sig s A Γ Δ cs rs') (hs : SubCs rs' rs) (hw : CWFs s [] rs) :
    CompsTy sig s A Γ Δ cs rs := by
  induction cs generalizing rs' rs with
  | nil => cases h; cases hs; exact .nil
  | cons c cs ih =>
    cases h with
    | cons hc hcs => cases hs with
      | cons ha has => cases hw with
        | cons hw1 hws => exact .cons (.effects (.sub hc ha hw1) (subC_effects ha)) (ih hcs has hws)

theorem CasesTy.mem (h : CasesTy sig s A Γ Δ es t bs r) (hm : (pat, b) ∈ bs) :
    CompTy sig s A (patternBindings pat t ++ Γ) Δ es b r := by
  induction bs with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hp hb hs =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact hb
      · exact ih hs hm

theorem Cases.frameFree_mem {bs : List (Pat × Comp)} (h : Cases.FrameFree bs) (hm : (pat, b) ∈ bs) :
    Unified.FrameFree b := by
  induction bs with
  | nil => cases hm
  | cons x xs ih =>
    obtain ⟨p0, b0⟩ := x
    rcases List.mem_cons.mp hm with he | hm
    · cases he; exact h.1
    · exact ih h.2 hm

theorem FieldsTy.mem (h : FieldsTy sig s A Γ Δ es fs ts) (hm : (tag, c) ∈ fs) :
    ∃ r, (tag, r) ∈ ts ∧ CompTy sig s A Γ Δ es c r := by
  induction fs generalizing ts with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hc hs =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact ⟨_, List.mem_cons_self, hc⟩
      · obtain ⟨r, hr, ht⟩ := ih hs hm
        exact ⟨r, List.mem_cons_of_mem _ hr, ht⟩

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

theorem TypeFieldsWF.mem (h : TypeFieldsWF s B fs) (hm : (tag, r) ∈ fs) : CWF s B r := by
  induction fs with
  | nil => cases hm
  | cons x xs ih =>
    cases h with
    | cons hr hs =>
      rcases List.mem_cons.mp hm with he | hm
      · cases he; exact hr
      · exact ih hs hm

theorem fn_inv (h : CompTy sig s A Γ Δ es (.fn es0 ts rs b) (.fn fs ts' rs' r)) :
    ∃ q pc, Included es0 fs ∧ SubVs ts' ts ∧ SubCs rs' rs ∧ SubC q r ∧
      CWF s [] (.fn es0 ts rs q) ∧ CWF s [] r ∧ Included pc s ∧ CWFs pc [] rs ∧
      CompTy sig (Resource.call 0 :: Scope.shift s) (shiftAbortEnv A)
        ((ts ++ Γ).map VTy.shift) (enterContext pc rs Δ) es0 b q.shift := by
  obtain ⟨q0, ⟨q, pc, rfl, hpc, hcs, hw, hb⟩, hwd⟩ := expose h
  rcases hwd with he | ⟨hsub, hw'⟩
  · cases he
    have hr : CWF s [] r := by cases hw with | fn _ _ _ hr => exact hr
    exact ⟨r, pc, fun _ h => h, SubVs.refl' _, SubCs.refl' _, .refl, hw, hr, hpc, hcs, hb⟩
  · obtain ⟨_, _, _, _, he, h1, h2, h3, h4⟩ := subC_shape hsub
    cases he
    have hr : CWF s [] r := by cases hw' with | fn _ _ _ hr => exact hr
    exact ⟨q, pc, h1, h2, h3, h4, hw, hr, hpc, hcs, hb⟩

theorem bundle_inv (h : CompTy sig s A Γ Δ es (.bundle fs) (.bundle ts)) (hm : (tag, c) ∈ fs) (ht : (tag, r) ∈ ts) :
    ∃ r0, CompTy sig s A Γ Δ es c r0 ∧ Widen s r0 r := by
  obtain ⟨q0, ⟨ts0, rfl, hf, hn⟩, hwd⟩ := expose h
  obtain ⟨r0, hr0, hc⟩ := hf.mem hm
  have hn0 : (ts0.map Prod.fst).Nodup := by rw [← fields_labels hf]; exact hn
  rcases hwd with he | ⟨hsub, hw⟩
  · cases he
    exact ⟨r0, hc, .inl (Core.pair_unique hn0 hr0 ht)⟩
  · obtain ⟨gs, he, hsf⟩ := subC_shape hsub
    cases he
    obtain ⟨r', hr', hs'⟩ := hsf.mem hr0
    have hn' : (ts.map Prod.fst).Nodup := by rw [← hsf.fst]; exact hn0
    have := Core.pair_unique hn' hr' ht
    subst this
    have hwr : CWF s [] r' := by cases hw with | bundle hf _ => exact hf.mem ht
    exact ⟨r0, hc, .inr ⟨hs', hwr⟩⟩

theorem openCall_renOK (s : Scope) (A : AbortEnv) (pc : Scope) (ts : List VTy) (rs : List CTy) :
    RenOK (openCall s) (fun i => i) (fun i => i) (.call 0 :: Scope.shift s) (shiftAbortEnv A)
      ((ts ++ []).map VTy.shift) (enterContext pc rs []) s A (ts ++ []) (rs.map (fun c => (s, c)) ++ []) where
  scope := by
    rw [Scope.subst_cons, Scope.subst_call, openCall_shift_scope]
    intro x hx
    rcases List.mem_append.mp hx with hx | hx
    · simpa [openCall] using hx
    · exact hx
  abort := by
    intro l t hm _
    rw [shiftAbortEnv_lookup] at hm
    cases hA : A.lookup l with
    | none => rw [hA] at hm; cases hm
    | some t0 => rw [hA] at hm; cases hm; rw [openCall_shift_vty]
  vals := by
    intro i t hi
    obtain ⟨t0, ht0, rfl⟩ := lookup_map hi
    rw [openCall_shift_vty]; exact ht0
  comps := by
    intro i sc q hi
    rcases enterContext_lookup hi with ⟨hn, rfl, c, hc, rfl⟩ | ⟨_, _, _, hq, _, _⟩
    · refine ⟨s, ?_, ?_⟩
      · rw [openCall_shift_cty, List.append_nil, List.getElem?_map, hc]; rfl
      · rw [Scope.subst_cons, Scope.subst_call, openCall_shift_scope]
        exact fun x hx => List.mem_append_left _ (by simpa [openCall] using hx)
    · simp at hq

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

theorem capValues_refs (hc : CapValues caps refs) : ∀ {refs'}, ValsTy sig s A Γ Δ caps (refs'.map VTy.cap) →
    refs' = refs := by
  induction hc with
  | nil => intro refs' h; cases refs' <;> simp_all; cases h
  | cons _ ih =>
    intro refs' h
    cases refs' with
    | nil => cases h
    | cons r refs' =>
      cases h with
      | cons hv hs =>
        obtain ⟨rfl, _⟩ := val_cap_ref hv _ _ _ r rfl rfl
        rw [ih hs]

set_option linter.unusedSectionVars false in
section
variable {p : Program} (hp : p.WellTyped)
include hp

theorem preserve_letReturn (h : CompTy p.signature s A [] [] es (.letE (.ret v) b) r)
    (hok : RuntimeOK (.letE (.ret v) b)) : CompTy p.signature s A [] [] es (instantiate b [v] []) r := by
  obtain ⟨q, ⟨t, hc, hb⟩, hw⟩ := expose h
  exact hw.cast (CompTy.instantiate_vals hp.1 hp.formed.closed (ts := [t]) hb hok.2
    (.cons (ret_inv hc) .nil) ⟨hok.1, trivial⟩)

theorem preserve_dup (h : CompTy p.signature s A [] [] es (.dup v b) r)
    (hok : RuntimeOK (.dup v b)) : CompTy p.signature s A [] [] es (instantiate b [v] []) r := by
  obtain ⟨q, ⟨t, hv, hb⟩, hw⟩ := expose h
  exact hw.cast (CompTy.instantiate_vals hp.1 hp.formed.closed (ts := [t]) hb hok.2 (.cons hv .nil) ⟨hok.1, trivial⟩)

theorem preserve_drop (h : CompTy p.signature s A [] [] es (.drop v) r) :
    CompTy p.signature s A [] [] es (.ret (.tuple [])) r := by
  obtain ⟨q, ⟨t, rfl, _⟩, hw⟩ := expose h
  exact hw.cast (.ret (.tuple .nil))

theorem preserve_forceThunk (h : CompTy p.signature s A [] [] es (.force (.thunk c)) r)
    (hok : RuntimeOK (.force (.thunk c))) (hinv : RunInv s A es) : CompTy p.signature s A [] [] es c r := by
  obtain ⟨q, ⟨captures, hv⟩, hw⟩ := expose h
  obtain ⟨cs, q', hi, hsub, hs, _, hb⟩ := thunk_inv hv c captures q rfl ⟨fun _ h => h, .refl⟩
  have hwq : CWF s [] q := by
    cases hv.regular with | thunk hi' hwq => exact CWF.mono hi' (fun _ h => h) hwq
  have hb' := CompTy.weaken hp.1 hp.formed.closed hb hok hs (fun l t hm _ => (AbortEnv.lookup_restrict_some hm).1)
  refine hw.cast (.sub (.effects hb' ?_) hsub hwq)
  intro x hx
  obtain ⟨y, hy, he⟩ := List.mem_filterMap.mp hx
  cases y with
  | capability c0 => cases he; exact (hinv.1 _).mpr (hs _ hy)
  | abort _ => cases he
  | call _ => cases he

theorem preserve_forceValue (h : CompTy p.signature s A [] [] es (.force v) r) (he : ValueEval v w) :
    CompTy p.signature s A [] [] es (.force w) r := by
  obtain ⟨q, ⟨captures, hv⟩, hw⟩ := expose h
  exact hw.cast (.force (valueEval_preservation hv he))

theorem preserve_matchValue (h : CompTy p.signature s A [] [] es (.matchE v bs) r) (he : ValueEval v w) :
    CompTy p.signature s A [] [] es (.matchE w bs) r := by
  obtain ⟨q, ⟨t, hv, hx, hc⟩, hw⟩ := expose h
  exact hw.cast (.matchE (valueEval_preservation hv he) hx hc)

theorem preserve_performValue (h : CompTy p.signature s A [] [] es (.perform v op vs) r) (he : ValueEval v w) :
    CompTy p.signature s A [] [] es (.perform w op vs) r := by
  obtain ⟨q, ⟨ref, o, rfl, hv, ho, hvs, hwr⟩, hw⟩ := expose h
  exact hw.cast (.perform (valueEval_preservation hv he) ho hvs hwr)

theorem preserve_globalValues (h : CompTy p.signature s A [] [] es (.global n caps) r) (he : ValuesEval caps caps') :
    CompTy p.signature s A [] [] es (.global n caps') r := by
  obtain ⟨q, ⟨f, refs, rfl, rfl, hf, hr, hv, hi, hwf⟩, hw⟩ := expose h
  exact hw.cast (.global hf hr (valuesEval_preservation hv he) hi hwf)

theorem preserve_matchCase (h : CompTy p.signature s A [] [] es (.matchE v bs) r)
    (hok : RuntimeOK (.matchE v bs)) (he : ValueEval v w) (hm : (pat, b) ∈ bs) (hmatch : Matches pat w captures) :
    CompTy p.signature s A [] [] es (instantiate b captures []) r := by
  obtain ⟨q, ⟨t, hv, _, hc⟩, hw⟩ := expose h
  have hw' := valueEval_preservation hv he
  have hb := hc.mem hm
  exact hw.cast (CompTy.instantiate_vals hp.1 hp.formed.closed (by simpa using hb) (Cases.frameFree_mem hok.2 hm)
    (matches_typed hmatch hw') (matches_frameFree hmatch (valueEval_frameFree he hok.1)))

theorem preserve_bundleApp (h : CompTy p.signature s A [] [] es (.bundleApp (.bundle fs) tag) r)
    (hm : (tag, c) ∈ fs) : CompTy p.signature s A [] [] es c r := by
  obtain ⟨q, ⟨ts, hc, ht⟩, hw⟩ := expose h
  obtain ⟨r0, hc0, hw0⟩ := bundle_inv hc hm ht
  exact hw.cast (hw0.cast hc0)

theorem preserve_beta (h : CompTy p.signature s A [] [] es (.app (.fn es0 ts rs b) vs cs) r)
    (hok : RuntimeOK (.app (.fn es0 ts rs b) vs cs)) :
    CompTy p.signature s A [] [] es (instantiate (b.scopeSubst (openCall s)) vs cs) r := by
  obtain ⟨q, ⟨fs, ts', rs', hf, hfs, hvs, hcs⟩, hw⟩ := expose h
  obtain ⟨q0, pc, hes, hts, hrs, hq, hwf, hwr, hpc, hpcs, hb⟩ := fn_inv hf
  have hb' := CompTy.ren hp.1 hp.formed.closed hb hok.1 (openCall_renOK s A pc ts rs)
  rw [Comp.rename_id, openCall_shift_cty] at hb'
  obtain ⟨hwts, hwrs⟩ : VWFs s [] ts ∧ CWFs s [] rs := by
    cases hwf with | fn _ hv hc _ => exact ⟨hv, hc⟩
  have hbody := CompTy.instantiate hp.1 hp.formed.closed hb'
    ((Comp.frameFree_scopeSubst _ _).mpr hok.1) (hvs.sub hts hwts) hok.2.1 (hcs.sub hrs hwrs) hok.2.2
    (fun _ _ hm _ _ => hm)
  exact hw.cast (.sub (.effects hbody (fun x hx => hfs x (hes x hx))) hq hwr)

theorem preserve_withReturn (h : CompTy p.signature s A [] [] es (.frame l ns cs (.ret v)) r)
    (hok : RuntimeOK (.frame l ns cs (.ret v))) : CompTy p.signature s A [] [] es (.ret v) r := by
  obtain ⟨q, ⟨r0, rfl, hf, hwr, _, _, hb⟩, hw⟩ := expose h
  have hv := ValTy.transport hp.1 hp.formed.closed (ret_inv hb) hok.2 s A hwr
    (fun k t hm _ hk => by rwa [frame_lookup hf hk] at hm)
  exact hw.cast (.ret hv)

theorem preserve_abort (h : CompTy p.signature s A [] [] es (.frame l ns cs (e.plug (.abortAt l v))) r)
    (hok : RuntimeOK (.frame l ns cs (e.plug (.abortAt l v)))) (he : Active e) :
    CompTy p.signature s A [] [] es (.ret v) r := by
  obtain ⟨q, ⟨r0, rfl, hf, hwr, _, _, hb⟩, hw⟩ := expose h
  obtain ⟨hvok, _⟩ := context_runtimeOK_inv he (by intro _ _ h; cases h) hok.2
  obtain ⟨B, fs, q', hc, _, _, hl, _, _, _, _⟩ := focus_typing hb (e := e)
  obtain ⟨_, ⟨t, r', rfl, hlk, _, hv⟩, _⟩ := expose hc
  have hlF : Resource.abort l ∈ (Resource.abort l :: (capScope l ns ++ s)) := List.mem_cons_self
  rw [hl l hlF, AbortEnv.lookup_cons_self] at hlk
  cases hlk
  have hv' := ValTy.transport hp.1 hp.formed.closed hv hvok s A hwr (fun k t hm _ hk => by
    rw [hl k (frame_scope_included s l ns _ hk), frame_lookup hf hk] at hm; exact hm)
  exact hw.cast (.ret hv')

theorem preserve_perform (h : CompTy p.signature s A [] [] es (.frame l ns cs (e.plug (.perform (.cap l a cap) op vs))) r)
    (hok : RuntimeOK (.frame l ns cs (e.plug (.perform (.cap l a cap) op vs)))) (he : Active e)
    (hm : Clause.mk a op ts b ∈ cs) :
    CompTy p.signature s A [] [] es (.frame l ns cs (e.plug (instantiate b vs []))) r := by
  obtain ⟨q, ⟨r0, rfl, hf, hwr, hn, hcs, hb⟩, hw⟩ := expose h
  obtain ⟨hpok, _⟩ := context_runtimeOK_inv he (by intro _ _ h; cases h) hok.2
  obtain ⟨B, fs, q', hc, hgrow, hfe, hl, hcap, _, _, replace⟩ := focus_typing hb (e := e)
  obtain ⟨_, ⟨ref, o, rfl, hv, ho, hvs, _⟩, hwd⟩ := expose hc
  obtain ⟨rfl, hrm⟩ := val_cap_ref hv l a cap ref rfl rfl
  have hrF := hcap l a cap (abort_mem_labels List.mem_cons_self) hrm
  have hname : (a, cap) ∈ ns := by
    rcases List.mem_cons.mp hrF with hrF | hrF
    · cases hrF
    · rcases List.mem_append.mp hrF with hrF | hrF
      · exact (capScope_mem hrF).2
      · exact absurd (List.mem_flatMap.mpr ⟨_, hrF, by simp [Resource.labels, Effects.CapRef.labels]⟩) hf
  cases hcs with
  | intro complete sound bodies keys =>
    obtain ⟨cap', o', hn', ho', rfl⟩ := sound a op ts b hm
    have := Core.pair_unique hn hn' hname
    subst this
    have := operation_unique hp.1 ho' ho
    subst this
    have hbody := bodies a cap' op o' b hname ho hm
    have hff := Clauses.frameFree_mem hok.1 hm
    have hinst := CompTy.instantiate hp.1 hp.formed.closed (rs := []) (cs := []) (by simpa using hbody) hff hvs hpok.2
      .nil trivial (fun k u hk _ hkF => by rw [← hl k hkF]; exact hk)
    have hinst' := CompTy.weaken hp.1 hp.formed.closed hinst (instantiate_frameFree hff hpok.2 trivial) hgrow
      (fun k t hk hkF => by rw [hl k hkF]; exact hk)
    exact hw.cast (.frame hf hwr hn (.intro complete sound bodies keys) (replace _ (hwd.cast (.effects hinst' hfe))))

theorem preserve_global (h : CompTy p.signature s A [] [] es (.global d.name caps) r)
    (hd : d ∈ p.declarations) (hr : References d.capabilities refs) (hc : CapValues caps refs) :
    CompTy p.signature s A [] [] es (d.toFn refs) r := by
  obtain ⟨q, ⟨f, refs', hname, rfl, hf, _, hv, hi, _⟩, hw⟩ := expose h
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
  have hrem := CompTy.remap (spec_remapOK refs') hp.1 (hp.formed.stable _ _) ht ff hcap
  have hscope : Included (Scope.remap (specializeRef refs') (fun k => k) (refScope (parameterRefs d.capabilities))) s := by
    intro x hx
    obtain ⟨y, hy, rfl⟩ := List.mem_map.mp hx
    obtain ⟨i, c0, rfl, hi0⟩ := parameterRefs_mem hy
    have hlen : i < refs'.length := by
      have : refs'.length = d.capabilities.length := by unfold References at hr; rw [← hr, List.length_map]
      rw [this]; exact (List.getElem?_eq_some_iff.mp hi0).1
    apply hi
    simp [Resource.remap, specializeRef, List.getElem?_eq_getElem hlen, refScope]
  have hw' := CompTy.weaken (A' := A) hp.1 hp.formed.closed hrem ((Comp.frameFree_remap _ _ _).mpr ff) hscope
    (fun _ _ hm _ => by simp [AbortEnv.remap] at hm)
  rw [FunctionSig.type_eq] at hw
  unfold Decl.toFn
  rw [Comp.specialize_eq]
  exact hw.cast (.effects hw' (fun _ h => by simp at h))
end

end Lumo.Soundness.Unified
