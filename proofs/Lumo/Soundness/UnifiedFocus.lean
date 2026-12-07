import Lumo.Soundness.UnifiedInversion
import Lumo.Soundness.UnifiedProgress

set_option linter.unusedSimpArgs false

/-! Typing of a computation in an active evaluation context. -/
namespace Lumo.Soundness.Unified

open Effects (CapRef EffectSet Included)

/- At run time the effects are exactly the capabilities in scope, and every abort boundary
is in scope, with its value's locality outside it and the value's type formed there. -/
def RunInv (s : Scope) (A : AbortEnv) (es : EffectSet) : Prop :=
  (∀ c, c ∈ es ↔ Resource.capability c ∈ s) ∧
  (∀ k t mb, (k, (t, mb)) ∈ A →
    Resource.abort k ∈ s ∧ mb <:+ s ∧ Resource.abort k ∉ mb ∧ VWF mb [] t)

theorem RunInv.wf (h : RunInv s A es) : AbortEnv.WF s A := fun l t mb hA _ =>
  let ⟨_, h2, h3, _⟩ := h.2 l t mb (AbortEnv.lookup_mem hA)
  ⟨h2, h3⟩

def Context.boundaries : Context → List Nat
  | .hole => []
  | .letE e _ | .app e _ _ | .bundleApp e _ | .binding _ _ e _ _ => e.boundaries
  | .frame l _ _ e => l :: e.boundaries

theorem capScope_label_eq (hm : k ∈ Scope.labels (capScope l ns)) : k = l := by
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
  · exact .inl (capScope_label_eq hm)
  · exact .inr hm

theorem frame_scope_suffix (s : Scope) (l : Nat) (ns : List (String × String)) :
    s <:+ .abort l :: (capScope l ns ++ s) :=
  (List.suffix_append _ _).trans (List.suffix_cons _ _)

theorem labels_of_suffix {a b : Scope} (h : a <:+ b) (hk : k ∈ Scope.labels a) : k ∈ Scope.labels b := by
  obtain ⟨r, hr, hk⟩ := List.mem_flatMap.mp hk
  exact List.mem_flatMap.mpr ⟨r, h.subset hr, hk⟩

theorem frame_lookup {A : AbortEnv} {e : VTy × Scope} (hf : l ∉ Scope.labels s)
    (hk : Resource.abort k ∈ s) : ((l, e) :: A).lookup k = A.lookup k := by
  have : k ≠ l := fun he => hf (he ▸ abort_mem_labels hk)
  exact AbortEnv.lookup_cons_ne _ _ this

theorem capScope_refs_mem {c : CapRef} : Resource.capability c ∈ capScope l ns ↔ c ∈ capRefs l ns := by
  simp [capScope]

theorem RunInv.frame (h : RunInv s A es) (hf : l ∉ Scope.labels s) (hw : VWF m [] r) (hm : m <:+ s)
    (ns : List (String × String)) :
    RunInv (.abort l :: (capScope l ns ++ s)) ((l, (r, m)) :: A) (capRefs l ns ++ es) := by
  have hs0 := frame_scope_suffix s l ns
  constructor
  · intro c
    simp only [List.mem_append, List.mem_cons, reduceCtorEq, false_or, capScope_refs_mem, h.1 c]
  · intro k t mb hmem
    rcases List.mem_cons.mp hmem with he | hmem
    · cases he
      exact ⟨List.mem_cons_self, hm.trans hs0, fun h => hf (abort_mem_labels (hm.subset h)), hw⟩
    · obtain ⟨hk, hmb, hn, hw'⟩ := h.2 k t mb hmem
      exact ⟨hs0.subset hk, hmb.trans hs0, hn, hw'⟩

theorem Bindings.names_append (xs ys : List Binding) :
    Bindings.names (xs ++ ys) = Bindings.names xs ++ Bindings.names ys := by
  induction xs with
  | nil => rfl
  | cons x xs ih => simp only [List.cons_append, Bindings.names, ih, List.append_assoc]

theorem Bindings.names_change (done rest : List Binding) (ns : List (String × String)) (c d : Comp) :
    Bindings.names (done ++ (.mk ns c :: rest)) = Bindings.names (done ++ (.mk ns d :: rest)) := by
  simp only [Bindings.names_append, Bindings.names, Binding.names]

theorem bindings_focus {done : List Binding}
    (h : BlockHandlersIndependent sig s A Γ Δ es r m (done ++ (.mk ns c :: rest))) :
    ∃ mh, CompTy sig s A Γ Δ es c (.handler r (ns.map Prod.snd)) mh ∧ mh <:+ m ∧
    (∀ d md, CompTy sig s A Γ Δ es d (.handler r (ns.map Prod.snd)) md → md <:+ m →
      BlockHandlersIndependent sig s A Γ Δ es r m (done ++ (.mk ns d :: rest))) := by
  induction done with
  | nil => cases h with | cons hc hm hr => exact ⟨_, hc, hm, fun d md hd hmd => .cons hd hmd hr⟩
  | cons b done ih =>
    cases h with
    | cons hb hmb hr =>
      obtain ⟨mh, hc, hm, replace⟩ := ih hr
      exact ⟨mh, hc, hm, fun d md hd hmd => .cons hb hmb (replace d md hd hmd)⟩

/- Equal restrictions to the whole scope give equal lookups of its boundaries. -/
theorem lookup_of_restricts (h : ∀ n, n <:+ s → AbortEnv.restrict B n = AbortEnv.restrict A n)
    (hk : Resource.abort k ∈ s) : B.lookup k = A.lookup k := by
  rw [← AbortEnv.lookup_restrict hk, h s (List.suffix_refl _), AbortEnv.lookup_restrict hk]

/- A computation in an active context is typed in the context's scope, and any computation
with that typing plugs back in with the whole typing. -/
inductive Focused (sig : Signature) (s : Scope) (A : AbortEnv) (Γ : ValueContext) (Δ : ComputationContext)
    (es : EffectSet) (e : Context) (c : Comp) (r : CTy) (m : Scope) : Prop where
  | mk (B : AbortEnv) (fs : EffectSet) (q : CTy) (mq : Scope)
      (typing : CompTy sig (e.scope s) B Γ Δ fs c q mq)
      (scopeGrow : s <:+ e.scope s) (effectsGrow : Included es fs)
      (restricts : ∀ n, n <:+ s → AbortEnv.restrict B n = AbortEnv.restrict A n)
      (capBack : ∀ k a cap, k ∈ Scope.labels s →
        Resource.capability (.local k a cap) ∈ e.scope s → Resource.capability (.local k a cap) ∈ s)
      (bounds : Included (Scope.labels (e.scope s)) (e.boundaries ++ Scope.labels s))
      (inv : RunInv s A es → RunInv (e.scope s) B fs)
      (replace : ∀ d, CompTy sig (e.scope s) B Γ Δ fs d q mq → CompTy sig s A Γ Δ es (e.plug d) r m) :
      Focused sig s A Γ Δ es e c r m

theorem focus_typing (h : CompTy sig s A Γ Δ es (e.plug c) r m) : Focused sig s A Γ Δ es e c r m := by
  induction e generalizing s A es r m with
  | hole =>
    exact .mk A es r m h (List.suffix_refl _) (fun _ h => h) (fun _ _ => rfl) (fun _ _ _ _ h => h)
      (fun _ h => h) id (fun _ h => h)
  | letE e b ih =>
    obtain ⟨q, mq, ⟨t, m₁, hc, hb⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', mq', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hc
    exact .mk B fs q' mq' hc hs hfe hl hcap hbd hinv (fun d hd => hw.cast (.letE (replace d hd) hb))
  | app e vs cs ih =>
    obtain ⟨q, mq, ⟨fs0, ts, rs, mv, mc, hf, hi, hv, hc⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', mq', hf, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hf
    exact .mk B fs q' mq' hf hs hfe hl hcap hbd hinv (fun d hd => hw.cast (.app (replace d hd) hi hv hc))
  | bundleApp e t ih =>
    obtain ⟨q, mq, ⟨ts, hc, hm⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', mq', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hc
    exact .mk B fs q' mq' hc hs hfe hl hcap hbd hinv (fun d hd => hw.cast (.bundleApp (replace d hd) hm))
  | frame l ns cs e ih =>
    obtain ⟨q, mq, ⟨t, rfl, hf, hwt, hn, hcs, hms, hb⟩, hw⟩ := expose h
    obtain ⟨B, fs, q', mq', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hb
    have hs0 := frame_scope_suffix s l ns
    refine .mk B fs q' mq' hc (hs0.trans hs) (fun x hx => hfe x (List.mem_append_right _ hx)) ?_ ?_ ?_ ?_ ?_
    · intro n hn
      rw [hl n (hn.trans hs0)]
      exact AbortEnv.restrict_cons_fresh A fun h => hf (labels_of_suffix hn h)
    · intro k a cap hk hm
      have hm' := hcap k a cap (labels_of_suffix hs0 hk) hm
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
    · exact fun h => hinv (h.frame hf hwt hms ns)
    · exact fun d hd => hw.cast (.frame hf hwt hn hcs hms (replace d hd))
  | binding done ns e rest b ih =>
    obtain ⟨q, mq, ⟨t, L, rfl, hwt, hn, hh, hms, hb⟩, hw⟩ := expose h
    obtain ⟨mh, hc, hmh, replaceBindings⟩ := bindings_focus hh
    obtain ⟨B, fs, q', mq', hc, hs, hfe, hl, hcap, hbd, hinv, replace⟩ := ih hc
    refine .mk B fs q' mq' hc hs hfe hl hcap hbd hinv ?_
    intro d hd
    apply hw.cast
    have hnames := Bindings.names_change done rest ns (e.plug c) (e.plug d)
    refine .withE L hwt (by rw [← hnames]; exact hn) (replaceBindings _ _ (replace d hd) hmh) hms ?_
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
