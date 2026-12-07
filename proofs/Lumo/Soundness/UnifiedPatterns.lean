import Lumo.Soundness.UnifiedValues
import Lumo.Soundness.UnifiedNarrow

/-! Patterns under a smaller scrutinee type: exhaustiveness is kept, pattern variables get
smaller types, and the cases still check. Inference checks a match at the principal type of
its scrutinee. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

theorem Exhaustive.sub (h : Exhaustive t bs) (hs : SubV t' t) : Exhaustive t' bs :=
  fun v hv => h v (.sub hv hs)

theorem SubVs.append : SubVs as bs → SubVs as' bs' → SubVs (as ++ as') (bs ++ bs')
  | .nil, h => h
  | .cons h hs, h' => .cons h (SubVs.append hs h')

mutual
/-- Projecting a field is monotone. -/
theorem SubV.field : SubV a b → ∀ i, SubV (a.field i) (b.field i)
  | .refl, _ => .refl
  | .trans h1 h2, i => .trans (SubV.field h1 i) (SubV.field h2 i)
  | .bot_v, _ => .bot_v
  | .unionLeft, _ => .unionLeft
  | .unionRight, _ => .unionRight
  | .unionElim h1 h2, i => .unionElim (SubV.field h1 i) (SubV.field h2 i)
  | .tuple hs, i => by simp only [VTy.field]; exact SubVs.getD hs i
  | .thunk _, _ => .refl
theorem SubVs.getD : SubVs as bs → ∀ i : Nat, SubV ((as[i]?).getD .bot_v) ((bs[i]?).getD .bot_v)
  | .nil, _ => .refl
  | .cons h _, 0 => h
  | .cons _ hs, i + 1 => SubVs.getD hs i
end

mutual
theorem patternBindings_sub : ∀ (p : Pat) {t' t : VTy}, SubV t' t →
    SubVs (patternBindings p t') (patternBindings p t)
  | .tag _, _, _, _ => by simp only [patternBindings]; exact .nil
  | .capture, _, _, h => by simp only [patternBindings]; exact .cons h .nil
  | .tuple ps, _, _, h => by simp only [patternBindings]; exact patternFields_sub ps h 0
theorem patternFields_sub : ∀ (ps : List Pat) {t' t : VTy}, SubV t' t → ∀ i,
    SubVs (patternFields ps t' i) (patternFields ps t i)
  | [], _, _, _, _ => by simp only [patternFields]; exact .nil
  | p :: ps, _, _, h, i => by
    simp only [patternFields]
    exact SubVs.append (patternBindings_sub p (h.field i)) (patternFields_sub ps h (i + 1))
end

mutual
theorem patternBindings_wf : ∀ (p : Pat) {t : VTy}, VWF m [] t → ∀ x ∈ patternBindings p t, VWF m [] x
  | .tag _, _, _ => by simp [patternBindings]
  | .capture, _, h => by simp only [patternBindings, List.mem_singleton]; rintro x rfl; exact h
  | .tuple ps, _, h => by simp only [patternBindings]; exact patternFields_wf ps h 0
theorem patternFields_wf : ∀ (ps : List Pat) {t : VTy}, VWF m [] t → ∀ i,
    ∀ x ∈ patternFields ps t i, VWF m [] x
  | [], _, _, _ => by simp [patternFields]
  | p :: ps, _, h, i => by
    simp only [patternFields, List.mem_append]
    rintro x (hx | hx)
    · exact patternBindings_wf p (VWF.field h i) x hx
    · exact patternFields_wf ps h (i + 1) x hx
end

/-- Binding smaller types at an outer locality narrows the context. -/
theorem Narrow.bindings : ∀ {ts' ts : List VTy}, SubVs ts' ts → (∀ x ∈ ts', VWF m' [] x) →
    m' <:+ m → ∀ Γ : ValueContext, Narrow (ts.map (·, m) ++ Γ) (ts'.map (·, m') ++ Γ)
  | [], _, .nil, _, _, Γ => Narrow.refl Γ
  | a :: as, b :: bs, .cons hab hs, hw, hm, Γ => by
    have ih := Narrow.bindings hs (fun x hx => hw x (List.mem_cons_of_mem _ hx)) hm Γ
    intro i t k hi
    cases i with
    | zero =>
      simp only [List.map_cons, List.cons_append, List.getElem?_cons_zero, Option.some.injEq,
        Prod.mk.injEq] at hi
      obtain ⟨rfl, rfl⟩ := hi
      exact ⟨a, m', rfl, hab, hm, fun _ => hw a (by simp)⟩
    | succ i =>
      simp only [List.map_cons, List.cons_append, List.getElem?_cons_succ] at hi ⊢
      exact ih i t k hi

/-- Cases checked against a scrutinee type also check against a smaller one, formed at an
outer locality. -/
theorem CasesTy.narrowScrutinee (h : CasesTy sig s A Γ Δ es t mv bs r m) (hs : SubV t' t)
    (hm : mv' <:+ mv) (hw : VWF mv' [] t') : CasesTy sig s A Γ Δ es t' mv' bs r m := by
  induction bs generalizing m with
  | nil => cases h; exact .nil
  | cons x xs ih =>
    cases h with
    | cons hp hb hrest hmm =>
      exact .cons hp (CompTy.narrow hb (Narrow.bindings (patternBindings_sub _ hs)
        (patternBindings_wf _ hw) hm Γ)) (ih hrest) hmm

end Lumo.Soundness.Unified
