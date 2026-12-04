import Lumo.Soundness.UnifiedInversion
import Lumo.Soundness.UnifiedProgress

set_option linter.unusedSimpArgs false

/-! Typing of a computation in an active evaluation context. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- At run time the effects are exactly the capabilities in scope, and every abort
boundary in scope answers with a type formed in that scope. -/
def RunInv (s : Scope) (A : AbortEnv) (es : EffectSet) : Prop :=
  (∀ c, c ∈ es ↔ Resource.capability c ∈ s) ∧
  (∀ k t, (k, t) ∈ A → Resource.abort k ∈ s ∧ VWF s [] t)

def Context.boundaries : Context → List Nat
  | .hole => []
  | .letE e _ | .app e _ _ | .bundleApp e _ | .binding _ _ e _ _ => e.boundaries
  | .frame l _ _ e => l :: e.boundaries

theorem capScope_labels (hm : k ∈ Scope.labels (capScope l ns)) : k = l := by
  obtain ⟨r, hr, hk⟩ := List.mem_flatMap.mp hm
  simp only [capScope, capRefs, Effects.capRefs, List.map_map, List.mem_map] at hr
  obtain ⟨⟨a, c⟩, _, rfl⟩ := hr
  simpa [Resource.labels, Effects.CapRef.labels] using hk

theorem frame_scope_labels (hm : k ∈ Scope.labels (.abort l :: (capScope l ns ++ s))) :
    k = l ∨ k ∈ Scope.labels s := by
  simp only [Scope.labels, List.flatMap_cons, List.flatMap_append, Resource.labels,
    List.mem_append, List.mem_singleton] at hm
  rcases hm with hm | hm | hm
  · exact .inl hm
  · exact .inl (capScope_labels hm)
  · exact .inr hm

theorem frame_scope_included (s : Scope) (l : Nat) (ns : List (String × String)) :
    Included s (.abort l :: (capScope l ns ++ s)) :=
  fun _ hx => List.mem_cons_of_mem _ (List.mem_append_right _ hx)

theorem frame_lookup {A : AbortEnv} {r : VTy} (hf : l ∉ Scope.labels s) (hk : Resource.abort k ∈ s) :
    ((l, r) :: A).lookup k = A.lookup k := by
  have : k ≠ l := fun he => hf (he ▸ abort_mem_labels hk)
  exact AbortEnv.lookup_cons_ne _ _ this

theorem capScope_refs_mem {c : CapRef} : Resource.capability c ∈ capScope l ns ↔ c ∈ capRefs l ns := by
  simp [capScope]

theorem RunInv.frame (h : RunInv s A es) (hf : l ∉ Scope.labels s) (hw : VWF s [] r)
    (ns : List (String × String)) :
    RunInv (.abort l :: (capScope l ns ++ s)) ((l, r) :: A) (capRefs l ns ++ es) := by
  constructor
  · intro c
    simp only [List.mem_append, List.mem_cons, reduceCtorEq, false_or, capScope_refs_mem, h.1 c]
  · intro k t hm
    rcases List.mem_cons.mp hm with he | hm
    · cases he
      exact ⟨List.mem_cons_self, VWF.mono (frame_scope_included s l ns) (fun _ h => h) hw⟩
    · obtain ⟨hk, hw'⟩ := h.2 k t hm
      exact ⟨frame_scope_included s l ns _ hk, VWF.mono (frame_scope_included s l ns) (fun _ h => h) hw'⟩

theorem Bindings.names_append (xs ys : List Binding) :
    Bindings.names (xs ++ ys) = Bindings.names xs ++ Bindings.names ys := by
  induction xs with
  | nil => rfl
  | cons x xs ih => simp only [List.cons_append, Bindings.names, ih, List.append_assoc]

theorem Bindings.names_change (done rest : List Binding) (ns : List (String × String)) (c d : Comp) :
    Bindings.names (done ++ (.mk ns c :: rest)) = Bindings.names (done ++ (.mk ns d :: rest)) := by
  simp only [Bindings.names_append, Bindings.names, Binding.names]

theorem bindings_focus {done : List Binding}
    (h : BlockHandlersIndependent sig s A Γ Δ es r (done ++ (.mk ns c :: rest))) :
    CompTy sig s A Γ Δ es c (.handler r (ns.map Prod.snd)) ∧
    (∀ d, CompTy sig s A Γ Δ es d (.handler r (ns.map Prod.snd)) →
      BlockHandlersIndependent sig s A Γ Δ es r (done ++ (.mk ns d :: rest))) := by
  induction done with
  | nil => cases h with | cons hc hr => exact ⟨hc, fun d hd => .cons hd hr⟩
  | cons b done ih =>
    cases h with
    | cons hb hr =>
      obtain ⟨hc, replace⟩ := ih hr
      exact ⟨hc, fun d hd => .cons hb (replace d hd)⟩

inductive Focused (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : List VTy) (Δ : ComputationContext)
    (es : EffectSet) (e : Context) (c : Comp) (r : CTy) : Prop where
  | mk (B : AbortEnv) (fs : EffectSet) (q : CTy)
      (typing : CompTy sig (e.scope s) B Γ Δ fs c q)
      (scopeGrow : Included s (e.scope s)) (effectsGrow : Included es fs)
      (lookup : ∀ k, Resource.abort k ∈ s → B.lookup k = A.lookup k)
      (capBack : ∀ k a cap, k ∈ Scope.labels s →
        Resource.capability (.local k a cap) ∈ e.scope s → Resource.capability (.local k a cap) ∈ s)
      (bounds : Included (Scope.labels (e.scope s)) (e.boundaries ++ Scope.labels s))
      (inv : RunInv s A es → RunInv (e.scope s) B fs)
      (replace : ∀ d, CompTy sig (e.scope s) B Γ Δ fs d q → CompTy sig s A Γ Δ es (e.plug d) r) :
      Focused sig s A Γ Δ es e c r

theorem focus_typing (h : CompTy sig s A Γ Δ es (e.plug c) r) : Focused sig s A Γ Δ es e c r := by
  induction e generalizing s A es r with
  | hole =>
    exact .mk A es r h (fun _ h => h) (fun _ h => h) (fun _ _ => rfl) (fun _ _ _ _ h => h) (fun _ h => h) id (fun _ h => h)
  | letE e b ih =>
    obtain ⟨q, ⟨t, hc, hb⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hc
    exact .mk B fs q' hc hs hfe hl hcap hbd hinv (fun d hd => hw.cast (.letE (replace d hd) hb))
  | app e vs cs ih =>
    obtain ⟨q, ⟨fs0, ts, rs, hf, hi, hv, hc⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', hf, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hf
    exact .mk B fs q' hf hs hfe hl hcap hbd hinv (fun d hd => hw.cast (.app (replace d hd) hi hv hc))
  | bundleApp e t ih =>
    obtain ⟨q, ⟨ts, hc, hm⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hc
    exact .mk B fs q' hc hs hfe hl hcap hbd hinv (fun d hd => hw.cast (.bundleApp (replace d hd) hm))
  | frame l ns cs e ih =>
    obtain ⟨q, ⟨t, rfl, hf, hwt, hn, hcs, hb⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hb
    have hs0 := frame_scope_included s l ns
    refine .mk B fs q' hc (fun x hx => hs _ (hs0 x hx)) (fun x hx => hfe x (List.mem_append_right _ hx)) ?_ ?_ ?_ ?_ ?_
    · intro k hk
      rw [hl k (hs0 _ hk), frame_lookup hf hk]
    · intro k a cap hk hm
      have hm' := hcap k a cap (Scope.labels_mono hs0 k hk) hm
      rcases List.mem_cons.mp hm' with hm' | hm'
      · cases hm'
      · rcases List.mem_append.mp hm' with hm' | hm'
        · obtain ⟨rfl, _⟩ := capScope_mem hm'
          exact absurd hk hf
        · exact hm'
    · intro k hk
      rcases List.mem_append.mp (hbd k hk) with hk | hk
      · exact List.mem_append_left _ (List.mem_cons_of_mem _ hk)
      · rcases frame_scope_labels hk with rfl | hk
        · exact List.mem_append_left _ List.mem_cons_self
        · exact List.mem_append_right _ hk
    · exact fun h => hinv (h.frame hf hwt ns)
    · exact fun d hd => hw.cast (.frame hf hwt hn hcs (replace d hd))
  | binding done ns e rest b ih =>
    obtain ⟨q, ⟨t, L, rfl, hwt, hn, hh, hb⟩, hw⟩ := expose h
    obtain ⟨hc, replaceBindings⟩ := bindings_focus hh
    obtain ⟨B, fs, q', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hc
    refine .mk B fs q' hc hs hfe hl hcap hbd hinv ?_
    intro d hd
    apply hw.cast
    have hnames := Bindings.names_change done rest ns (e.plug c) (e.plug d)
    refine .withE L hwt (by rw [← hnames]; exact hn) (replaceBindings _ (replace d hd)) ?_
    intro l hl hs'
    rw [← hnames]
    exact hb l hl hs'

theorem context_boundaries_labels (e : Context) (c : Comp) : Included e.boundaries (e.plug c).labels := by
  induction e with
  | hole => exact fun _ h => False.elim (List.not_mem_nil h)
  | letE e b ih => exact fun k hk => List.mem_append_left _ (ih k hk)
  | app e vs cs ih =>
    exact fun k hk => List.mem_append_left _ (List.mem_append_left _ (ih k hk))
  | bundleApp e t ih => exact fun k hk => ih k hk
  | frame l ns cs e ih =>
    intro k hk
    rcases List.mem_cons.mp hk with rfl | hk
    · exact List.mem_cons_self
    · exact List.mem_cons_of_mem _ (List.mem_append_right _ (ih k hk))
  | binding done ns e rest b ih =>
    intro k hk
    change k ∈ Bindings.labels (done ++ (.mk ns (e.plug c) :: rest)) ++ b.labels
    have : ∀ xs ys : List Binding, Bindings.labels (xs ++ ys) = Bindings.labels xs ++ Bindings.labels ys := by
      intro xs ys
      induction xs with
      | nil => rfl
      | cons x xs ih => cases x; simp only [List.cons_append, Bindings.labels, ih, List.append_assoc]
    rw [this]
    exact List.mem_append_left _ (List.mem_append_right _ (List.mem_append_left _ (ih k hk)))

/- Run-time well-formedness inside active contexts. -/
def NotHandler (c : Comp) : Prop := ∀ r cs, c ≠ .handler r cs

theorem bindings_runtimeOK_nonhandler (h : NotHandler c) :
    Bindings.RuntimeOK (.mk ns c :: bs) ↔ RuntimeOK c ∧ Bindings.FrameFree bs := by
  cases c <;> simp only [Bindings.RuntimeOK]
  exact absurd rfl (h _ _)

theorem bindings_runtimeOK_any (hc : RuntimeOK d) (hbs : Bindings.FrameFree bs) :
    Bindings.RuntimeOK (.mk ns d :: bs) := by
  cases d <;> simp only [Bindings.RuntimeOK]
  case handler r cs => exact ⟨hc, bindings_frameFree_runtimeOK bs hbs⟩
  all_goals exact ⟨hc, hbs⟩

theorem bindings_runtimeOK_done (hd : HandlersDone done) :
    Bindings.RuntimeOK (done ++ bs) ↔ Bindings.RuntimeOK done ∧ Bindings.RuntimeOK bs := by
  induction done with
  | nil => simp [Bindings.RuntimeOK]
  | cons b done ih =>
    obtain ⟨ns, r, cs, rfl⟩ := hd b List.mem_cons_self
    have ih := ih (fun x hx => hd x (List.mem_cons_of_mem _ hx))
    simp only [List.cons_append, Bindings.RuntimeOK, ih, and_assoc]

theorem context_nonhandler (he : Active e) (hc : NotHandler c) : NotHandler (e.plug c) := by
  cases he <;> simp_all [NotHandler, Context.plug]

theorem context_runtimeOK_inv (he : Active e) (hc : NotHandler c) (h : RuntimeOK (e.plug c)) :
    RuntimeOK c ∧ ∀ d, RuntimeOK d → RuntimeOK (e.plug d) := by
  induction he generalizing c with
  | hole => exact ⟨h, fun _ h => h⟩
  | letE he ih =>
    obtain ⟨h1, h2⟩ := ih hc h.1
    exact ⟨h1, fun d hd => ⟨h2 d hd, h.2⟩⟩
  | app he ih =>
    obtain ⟨h1, h2⟩ := ih hc h.1
    exact ⟨h1, fun d hd => ⟨h2 d hd, h.2⟩⟩
  | bundleApp he ih =>
    obtain ⟨h1, h2⟩ := ih hc h
    exact ⟨h1, fun d hd => h2 d hd⟩
  | frame he ih =>
    obtain ⟨h1, h2⟩ := ih hc h.2
    exact ⟨h1, fun d hd => ⟨h.1, h2 d hd⟩⟩
  | @binding done e ns rest b hd he ih =>
    obtain ⟨hbs, hb⟩ := h
    rw [bindings_runtimeOK_done hd, bindings_runtimeOK_nonhandler (context_nonhandler he hc)] at hbs
    obtain ⟨h1, h2⟩ := ih hc hbs.2.1
    refine ⟨h1, fun d hdd => ⟨?_, hb⟩⟩
    rw [bindings_runtimeOK_done hd]
    exact ⟨hbs.1, bindings_runtimeOK_any (h2 d hdd) hbs.2.2⟩

end Lumo.Soundness.Unified
