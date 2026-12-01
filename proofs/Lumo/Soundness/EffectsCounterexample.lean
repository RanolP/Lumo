import Lumo.Soundness.EffectsRuntime

namespace Lumo.Soundness.Effects.Counterexample

def result : VTy := .pure (.tag "unit")
def value : Val := .pure (.tag "unit")
def inner : Comp := .frame 0 [] (.ret value)
def before : Comp := .frame 0 [] (.force (.thunk inner))
def after : Comp := .frame 0 [] inner

theorem result_wf : VWF s result := .pure .tag

theorem empty_clauses : FrameClausesTy [] s A Γ [] l result [] [] := by
  apply FrameClausesTy.intro
  · simp
  · simp
  · simp

theorem inner_typed : CompTy [] [] A [] [] inner (.ret result) := by
  apply CompTy.frame (ns := [])
  · simp [Scope.labels]
  · exact result_wf
  · simp
  · exact empty_clauses
  · exact .ret (.pure .tag)

theorem before_typed : CompTy [] [] [] [] [] before (.ret result) := by
  apply CompTy.frame (ns := [])
  · simp [Scope.labels]
  · exact result_wf
  · simp
  · exact empty_clauses
  · apply CompTy.force (captures := [])
    · apply ValTy.thunk
      · simp [Included]
      · exact .ret result_wf
      · exact inner_typed
    · simp

theorem force_step : Step [] before after := by
  exact .context (e := .frame 0 [] .hole) (.frame .hole) .forceThunk

/- Expose the frame premise through effect widening and function subsumption. -/
theorem frame_origin (h : CompTy sig s A Γ es c t) :
    ∀ l cs b, c = .frame l cs b →
      l ∉ Scope.labels s ∧ ∃ r ns fs,
        CompTy sig (Resource.abort l :: (capScope l ns ++ s)) ((l, r) :: A) Γ fs b (.ret r) := by
  induction h using CompTy.rec
    (motive_1 := fun _ _ _ _ _ _ => True)
    (motive_2 := fun _ _ _ _ _ _ => True)
    (motive_4 := fun _ _ _ _ _ _ _ _ => True)
    (motive_5 := fun _ _ _ _ _ _ _ => True)
    (motive_6 := fun _ _ _ _ _ _ _ _ _ => True) with
  | frame fresh _ _ _ hb _ _ =>
      intro l cs b eq
      cases eq
      exact ⟨fresh, _, _, _, hb⟩
  | sub _ _ _ ih => exact ih
  | effects _ _ ih => exact ih
  | _ => intros; simp_all

theorem after_untypable : ¬ CompTy [] [] [] [] [] after (.ret result) := by
  intro h
  obtain ⟨_, r, ns, fs, hb⟩ := frame_origin h 0 [] inner rfl
  obtain ⟨hfresh, _⟩ := frame_origin hb 0 [] (.ret value) rfl
  apply hfresh
  simp [Scope.labels, Resource.labels]

theorem preservation_counterexample :
    ∃ c c', CompTy [] [] [] [] [] c (.ret result) ∧ Step [] c c' ∧
      ¬ CompTy [] [] [] [] [] c' (.ret result) :=
  ⟨before, after, before_typed, force_step, after_untypable⟩

theorem before_not_runtimeOK : ¬ RuntimeOK before := by
  simp [before, inner, RuntimeOK, Val.FrameFree, FrameFree]

end Lumo.Soundness.Effects.Counterexample
