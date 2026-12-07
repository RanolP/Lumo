import Lumo.Soundness.UnifiedDestructure

set_option linter.unusedSimpArgs false

/-! Preservation for the unified calculus. Together with `Unified.progress`, a closed
well-typed run-time computation either is terminal or steps to one of the same type. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem step_notHandler (hs : Step p s allocated c c') : NotHandler c := by
  induction hs with
  | context he _ ih => exact context_nonhandler he ih
  | _ => intro _ _ h; cases h

theorem Fields.frameFree_mem {fs : List (String × Comp)} (h : Fields.FrameFree fs) (hm : (tag, c) ∈ fs) :
    Unified.FrameFree c := by
  induction fs with
  | nil => cases hm
  | cons x xs ih =>
    obtain ⟨t, d⟩ := x
    rcases List.mem_cons.mp hm with he | hm
    · cases he; exact h.1
    · exact ih h.2 hm

theorem Clauses.frameFree_of_mem {cs : List Clause}
    (h : ∀ a op ts b, Clause.mk a op ts b ∈ cs → Unified.FrameFree b) : Clauses.FrameFree cs := by
  induction cs with
  | nil => trivial
  | cons c cs ih =>
    obtain ⟨a, op, ts, b⟩ := c
    exact ⟨h a op ts b List.mem_cons_self, ih fun a op ts b hm => h a op ts b (List.mem_cons_of_mem _ hm)⟩

theorem install_frameFree (ff : Clauses.FrameFree cs') (ff0 : Clauses.FrameFree cs) :
    Clauses.FrameFree (install l ns' cs' ++ cs) := by
  apply Clauses.frameFree_of_mem
  intro a op ts b hm
  rcases List.mem_append.mp hm with hm | hm
  · obtain ⟨_, b0, _, hc, rfl⟩ := install_origin hm
    exact (Comp.frameFree_labelAbort b0 l).mpr (Clauses.frameFree_mem ff hc)
  · exact Clauses.frameFree_mem ff0 hm

theorem runtimeOK_step (hp : p.WellTyped) (hs : Step p s allocated c c') (hok : RuntimeOK c) : RuntimeOK c' := by
  induction hs with
  | letReturn => exact frameFree_runtimeOK _ (instantiate_frameFree hok.2 ⟨hok.1, trivial⟩ trivial)
  | forceThunk => exact frameFree_runtimeOK _ hok
  | beta =>
    exact frameFree_runtimeOK _ (instantiate_frameFree hok.1 hok.2.1 hok.2.2)
  | global hd =>
    exact frameFree_runtimeOK _ ((Comp.frameFree_specialize _ _).mpr (hp.2 _ hd).1)
  | globalValues he => exact valuesEval_frameFree he hok
  | bundleApp hm => exact frameFree_runtimeOK _ (Fields.frameFree_mem hok hm)
  | matchCase he hbs _ _ hmatch =>
    subst hbs
    exact frameFree_runtimeOK _ (instantiate_frameFree (Cases.frameFree_mem (pat := _) hok.2 (List.mem_append_right _ List.mem_cons_self))
      (matches_frameFree hmatch (valueEval_frameFree he hok.1)) trivial)
  | dup => exact frameFree_runtimeOK _ (instantiate_frameFree hok.2 ⟨hok.1, trivial⟩ trivial)
  | drop => trivial
  | forceValue he => exact valueEval_frameFree he hok
  | matchValue he => exact ⟨valueEval_frameFree he hok.1, hok.2⟩
  | destructure => exact ⟨trivial, block_frameFree_runtimeOK _ hok⟩
  | install =>
    exact ⟨install_frameFree hok.2.1 hok.1, block_frameFree_runtimeOK _
      ((Block.frameFree_subst _ _ _ (valueArgs_frameFree (capValues_frameFree _ _))
        (compArgs_frameFree (cs := []) trivial)).mpr hok.2.2)⟩
  | perform he hm =>
    obtain ⟨hs1, hs2⟩ := Spot.runtimeOK_fill _ hok.2
    obtain ⟨hpok, rep⟩ := context_runtimeOK_inv he (by intro _ _ h; cases h) hs1
    exact ⟨hok.1, hs2 _ (rep _ (frameFree_runtimeOK _ (instantiate_frameFree (Clauses.frameFree_mem hok.1 hm) hpok.2 trivial)))⟩
  | performValue he => exact ⟨valueEval_frameFree he hok.1, hok.2⟩
  | withReturn => exact hok.2
  | abort he =>
    exact (context_runtimeOK_inv he (by intro _ _ h; cases h) (Spot.runtimeOK_fill _ hok.2).1).1
  | context he hs ih =>
    obtain ⟨hc, rep⟩ := context_runtimeOK_inv he (step_notHandler hs) hok
    exact rep _ (ih hc)

theorem preservation_typing (hp : p.WellTyped) (hs : Step p s allocated c c') :
    ∀ A es r m, CompTy p.signature s A [] [] es c r m → RuntimeOK c → RunInv s A es →
      Included (Scope.labels s) allocated → CompTy p.signature s A [] [] es c' r m := by
  induction hs with
  | letReturn => intro A es r m h hok hinv _; exact preserve_letReturn hp h hok hinv
  | forceThunk => intro A es r m h hok hinv _; exact preserve_forceThunk hp h hok hinv
  | beta => intro A es r m h hok hinv _; exact preserve_beta hp h hok hinv
  | global hd hr hc => intro A es r m h _ _ _; exact preserve_global hp h hd hr hc
  | globalValues he => intro A es r m h _ _ _; exact preserve_globalValues hp h he
  | bundleApp hm => intro A es r m h _ _ _; exact preserve_bundleApp hp h hm
  | matchCase he hbs _ _ hmatch =>
    intro A es r m h hok hinv _
    subst hbs
    exact preserve_matchCase hp h hok hinv he (List.mem_append_right _ List.mem_cons_self) hmatch
  | dup => intro A es r m h hok hinv _; exact preserve_dup hp h hok hinv
  | drop => intro A es r m h _ _ _; exact preserve_drop hp h
  | forceValue he => intro A es r m h _ _ _; exact preserve_forceValue hp h he
  | matchValue he => intro A es r m h _ _ _; exact preserve_matchValue hp h he
  | destructure _ hls hfr => intro A es r m h hok hinv _; exact preserve_destructure hp h hok hinv hls hfr
  | install => intro A es r m h hok hinv _; exact preserve_install hp h hok hinv
  | perform he hm => intro A es r m h hok hinv _; exact preserve_perform hp h hok he hm hinv
  | performValue he => intro A es r m h _ _ _; exact preserve_performValue hp h he
  | withReturn => intro A es r m h _ _ _; exact preserve_withReturn hp h
  | abort he => intro A es r m h _ _ _; exact preserve_abort hp h
  | @context e s c allocated c' he hs ih =>
    intro A es r m h hok hinv halloc
    obtain ⟨hcok, _⟩ := context_runtimeOK_inv he (step_notHandler hs) hok
    obtain ⟨B, fs, q, mq, hc, _, _, _, _, hbd, hinvB, replace⟩ := focus_typing h (e := e)
    refine replace _ (ih B fs q mq hc hcok (hinvB hinv) ?_)
    intro k hk
    rcases List.mem_append.mp (hbd k hk) with hk | hk
    · exact List.mem_append_left _ (context_boundaries_labels e c k hk)
    · exact List.mem_append_right _ (halloc k hk)

theorem preservation (hp : p.WellTyped)
    (h : CompTy p.signature [] [] [] [] [] c r m) (hok : RuntimeOK c) (hs : Step p [] [] c c') :
    CompTy p.signature [] [] [] [] [] c' r m ∧ RuntimeOK c' :=
  ⟨preservation_typing hp hs [] [] r m h hok ⟨fun _ => by simp, fun _ _ _ h => by cases h⟩
    (fun _ h => by simp [Scope.labels] at h), runtimeOK_step hp hs hok⟩

end Lumo.Soundness.Unified

namespace Lumo.Soundness.Unified

/- Reflexive-transitive closure of top-level reduction. -/
inductive Steps (p : Program) : Comp → Comp → Prop where
  | refl : Steps p c c
  | step : Step p [] [] c c' → Steps p c' c'' → Steps p c c''

/- Every computation reachable from a well-typed closed run-time computation keeps its type
and run-time invariant. -/
theorem steps_preservation (hp : p.WellTyped) (hs : Steps p c c')
    (h : CompTy p.signature [] [] [] [] [] c r m) (hok : RuntimeOK c) :
    CompTy p.signature [] [] [] [] [] c' r m ∧ RuntimeOK c' := by
  induction hs with
  | refl => exact ⟨h, hok⟩
  | step hs _ ih =>
    obtain ⟨h', hok'⟩ := preservation hp h hok hs
    exact ih h' hok'

/- Type safety: a well-typed closed program never gets stuck. -/
theorem type_safety (hp : p.WellTyped) (h : CompTy p.signature [] [] [] [] [] c r m) (hok : RuntimeOK c)
    (hs : Steps p c c') : Terminal c' ∨ ∃ c'', Step p [] [] c' c'' := by
  obtain ⟨h', hok'⟩ := steps_preservation hp hs h hok
  exact progress hp h' hok'

end Lumo.Soundness.Unified
